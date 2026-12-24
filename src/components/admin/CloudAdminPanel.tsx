import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { MAX_ADMIN_CAP, parseAdminCap } from "@/lib/cloud-admin-caps";
import { cn } from "@/lib/utils";
import type {
  CloudAdminState,
  CloudPathAdmin,
  CloudUsageWindow,
  UpdateCloudPathRequest,
  UpdateCloudSettingsRequest,
} from "@/types";

/**
 * Owner admin panel for Cloud AI admission (change `cloud-ai-paths-admin`).
 *
 * One form for the global settings, then one per path. Each form is sent whole
 * to its PUT route, which re-checks the admin identity, validates the body and
 * answers with the fresh state. Counted usage sits beside every limit; USD
 * totals are labelled as estimates because they sum the per-job estimate
 * snapshotted at admission, not provider bills.
 */

interface Props {
  initialState: CloudAdminState;
}

type SaveStatus = { kind: "idle" } | { kind: "saving" } | { kind: "saved" } | { kind: "error"; message: string };
type SaveResult = { state: CloudAdminState } | { error: string };
type SavePolicy = (url: string, body: UpdateCloudSettingsRequest | UpdateCloudPathRequest) => Promise<SaveResult>;

const ZERO_WINDOW: CloudUsageWindow = { jobs: 0, usd: "0.0000" };

const inputClass =
  "w-full rounded-lg border border-white/15 bg-(--lc-step-2) px-3 py-2 text-sm text-(--lc-ink) placeholder-white/30 focus:outline-none focus:ring-2 focus:ring-cyan-300/50";

/** Form text for a nullable value: empty means "no limit". */
function toText(value: number | string | null): string {
  return value === null ? "" : String(value);
}

/** A USD field stays a string end to end; empty → null. */
function usdValue(text: string): string | null {
  const trimmed = text.trim();
  return trimmed === "" ? null : trimmed;
}

const putJson: SavePolicy = async (url, body) => {
  let res: Response;
  try {
    res = await fetch(url, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    return { error: "The save could not be confirmed. Reload to check the current values before retrying." };
  }
  let payload: unknown = null;
  try {
    payload = await res.json();
  } catch {
    // fall through to the generic message below
  }
  if (res.ok && payload !== null) return { state: payload as CloudAdminState };
  const message = (payload as { error?: { message?: string } } | null)?.error?.message;
  return {
    error: message ?? `The save could not be confirmed (HTTP ${res.status}). Reload to check the current values.`,
  };
};

function Usage({ window, label }: { window: CloudUsageWindow; label: string }) {
  return (
    <span className="text-xs text-(--lc-dim)">
      {label}: <span className="font-semibold text-(--lc-ink)">{window.jobs}</span> jobs · est. $
      <span className="font-semibold text-(--lc-ink)">{window.usd}</span>
    </span>
  );
}

function Field({
  id,
  label,
  hint,
  usage,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  usage?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">
        {label}
      </label>
      {children}
      <div className="mt-1 flex flex-col gap-0.5">
        {usage}
        {hint && <span className="text-xs text-(--lc-dim)">{hint}</span>}
      </div>
    </div>
  );
}

function StatusLine({ status }: { status: SaveStatus }) {
  if (status.kind === "saving")
    return (
      <span role="status" className="text-sm text-(--lc-dim)">
        Saving…
      </span>
    );
  if (status.kind === "saved")
    return (
      <span role="status" className="text-sm text-emerald-300">
        Saved.
      </span>
    );
  if (status.kind === "error") {
    return (
      <span role="alert" className="text-sm text-red-300">
        {status.message}
      </span>
    );
  }
  return null;
}

function EnvBanner({ state }: { state: CloudAdminState }) {
  const { env, settings } = state;
  if (env.mode === "paused") {
    return (
      <div role="alert" className="rounded-xl border border-red-400/40 bg-red-500/10 p-4 text-sm text-red-100">
        <p className="font-semibold">Cloud AI is paused by the server: CLOUD_DAILY_CAP=0.</p>
        <p className="mt-1">
          Every public submission gets the maintenance message, whatever the settings below say. Maintainers listed in
          ADMIN_USER_IDS still get through, within the caps and budgets below; set the daily job cap to 0 to stop them
          too. Change the Worker secret to lift this pause.
        </p>
      </div>
    );
  }
  return (
    <div className="rounded-xl border border-white/10 bg-(--lc-step-1) p-4 text-sm">
      {env.mode === "unset" ? (
        <p>
          No env ceiling (CLOUD_DAILY_CAP is unset): the global daily cap is the database value,{" "}
          <strong>{env.effective_daily_cap}</strong>.
        </p>
      ) : (
        <p>
          Env ceiling CLOUD_DAILY_CAP=<strong>{env.configured}</strong>, database cap{" "}
          <strong>{settings.global_daily_cap}</strong>: effective global daily cap{" "}
          <strong>{env.effective_daily_cap}</strong>{" "}
          {env.source === "env" ? "(the env ceiling is limiting it)" : "(the database value applies)"}.
        </p>
      )}
    </div>
  );
}

interface FormProps {
  state: CloudAdminState;
  saving: boolean;
  onSave: SavePolicy;
}

interface PolicyDraft {
  revision: number;
  dailyCap: string;
  monthlyCap: string;
  dailyBudget: string;
  monthlyBudget: string;
}

interface SettingsDraft extends PolicyDraft {
  paused: boolean;
  /** The admin test path's id, or "" for none. */
  testPath: string;
}

/** A path's public state, shown next to its id so the admin can tell a dark path from the live one. */
function pathStateLabel(path: CloudPathAdmin): string {
  if (path.is_active) return "active for the public";
  return path.enabled ? "enabled, not active" : "disabled for the public";
}

function GlobalForm({ state, saving, onSave }: FormProps) {
  const { settings, usage, paths } = state;
  const [draft, setDraft] = useState<SettingsDraft | null>(null);
  const [status, setStatus] = useState<SaveStatus>({ kind: "idle" });
  const form = draft ?? {
    revision: settings.revision,
    paused: settings.paused,
    dailyCap: String(settings.global_daily_cap),
    monthlyCap: String(settings.global_monthly_cap),
    dailyBudget: toText(settings.global_daily_budget_usd),
    monthlyBudget: toText(settings.global_monthly_budget_usd),
    testPath: settings.admin_test_path_id ?? "",
  };

  function edit(changes: Partial<SettingsDraft>) {
    setDraft({ ...form, ...changes });
    setStatus({ kind: "idle" });
  }

  async function save() {
    if (saving) return;
    const dailyCap = parseAdminCap(form.dailyCap);
    const monthlyCap = parseAdminCap(form.monthlyCap);
    if (dailyCap == null || monthlyCap == null) {
      setStatus({
        kind: "error",
        message: `Enter daily and monthly job caps as whole numbers from 0 to ${MAX_ADMIN_CAP}.`,
      });
      return;
    }

    setStatus({ kind: "saving" });
    const result = await onSave("/api/admin/cloud-settings", {
      expected_revision: form.revision,
      paused: form.paused,
      global_daily_cap: dailyCap,
      global_monthly_cap: monthlyCap,
      global_daily_budget_usd: usdValue(form.dailyBudget),
      global_monthly_budget_usd: usdValue(form.monthlyBudget),
      admin_test_path_id: form.testPath === "" ? null : form.testPath,
    });
    if ("error" in result) {
      setStatus({ kind: "error", message: result.error });
      return;
    }
    setDraft(null);
    setStatus({ kind: "saved" });
  }

  function handleSubmit(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    void save();
  }

  const savedTestPath = paths.find((p) => p.id === settings.admin_test_path_id);

  return (
    <form onSubmit={handleSubmit} className="space-y-4 rounded-2xl border border-white/10 bg-(--lc-step-1) p-6">
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="text-xl font-semibold">Global limits</h2>
        <span className="text-xs text-(--lc-dim)">All paths together</span>
      </div>

      <label className="flex items-start gap-3 text-sm">
        <input
          type="checkbox"
          className="mt-1"
          checked={form.paused}
          disabled={status.kind === "saving"}
          onChange={(e) => {
            edit({ paused: e.target.checked });
          }}
        />
        <span>
          <span className="font-medium">Pause Cloud AI (database)</span>
          <span className="block text-xs text-(--lc-dim)">
            While paused, every public submission gets the maintenance message. Maintainers in ADMIN_USER_IDS still get
            through within the caps below; a daily job cap of 0 stops everyone.
          </span>
        </span>
      </label>
      {settings.paused && (
        <p className="rounded-lg bg-amber-400/10 px-3 py-2 text-sm text-amber-100">
          The database pause is on: no public Cloud AI job is admitted. Maintainers can still submit within the caps.
        </p>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          id="global-daily-cap"
          label="Daily job cap"
          hint="Required. 0 admits no job today, maintainers included."
          usage={<Usage label="Today" window={usage.global.day} />}
        >
          <input
            id="global-daily-cap"
            className={inputClass}
            inputMode="numeric"
            value={form.dailyCap}
            disabled={status.kind === "saving"}
            onChange={(e) => {
              edit({ dailyCap: e.target.value });
            }}
          />
        </Field>
        <Field
          id="global-monthly-cap"
          label="Monthly job cap"
          hint="Required. 0 admits no job this month."
          usage={<Usage label="This month" window={usage.global.month} />}
        >
          <input
            id="global-monthly-cap"
            className={inputClass}
            inputMode="numeric"
            value={form.monthlyCap}
            disabled={status.kind === "saving"}
            onChange={(e) => {
              edit({ monthlyCap: e.target.value });
            }}
          />
        </Field>
        <Field
          id="global-daily-budget"
          label="Daily budget (USD, estimated)"
          hint="Empty: no global daily budget."
          usage={<Usage label="Today" window={usage.global.day} />}
        >
          <input
            id="global-daily-budget"
            className={inputClass}
            inputMode="decimal"
            placeholder="no limit"
            value={form.dailyBudget}
            disabled={status.kind === "saving"}
            onChange={(e) => {
              edit({ dailyBudget: e.target.value });
            }}
          />
        </Field>
        <Field
          id="global-monthly-budget"
          label="Monthly budget (USD, estimated)"
          hint="Empty: no global monthly budget."
          usage={<Usage label="This month" window={usage.global.month} />}
        >
          <input
            id="global-monthly-budget"
            className={inputClass}
            inputMode="decimal"
            placeholder="no limit"
            value={form.monthlyBudget}
            disabled={status.kind === "saving"}
            onChange={(e) => {
              edit({ monthlyBudget: e.target.value });
            }}
          />
        </Field>
      </div>

      <Field
        id="admin-test-path"
        label="Admin test path"
        hint="Admins (ADMIN_USER_IDS) see the enhance page in this path's mode and can submit to it, while the public keeps the active path. The path may stay disabled for the public. Its jobs count toward every cap, global and the path's own. Use your own or licensed photos only."
      >
        <select
          id="admin-test-path"
          className={inputClass}
          value={form.testPath}
          disabled={status.kind === "saving"}
          onChange={(e) => {
            edit({ testPath: e.target.value });
          }}
        >
          <option value="">None</option>
          {paths.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label} ({p.id}) — {pathStateLabel(p)}
            </option>
          ))}
        </select>
      </Field>
      {savedTestPath && (
        <p className="rounded-lg bg-amber-400/10 px-3 py-2 text-sm text-amber-100">
          Admins are on the test path {savedTestPath.id} ({pathStateLabel(savedTestPath)}). Clear it when the test is
          done.
        </p>
      )}

      <div className="flex items-center gap-4">
        <Button type="submit" variant="beam" disabled={saving}>
          Save global limits
        </Button>
        <StatusLine status={status} />
      </div>
    </form>
  );
}

interface PathDraft extends PolicyDraft {
  enabled: boolean;
  activate: boolean;
  estimate: string;
}

function PathForm({ path, state, saving, onSave }: FormProps & { path: CloudPathAdmin }) {
  const usage = state.usage.paths[path.id] ?? { day: ZERO_WINDOW, month: ZERO_WINDOW };
  const [draft, setDraft] = useState<PathDraft | null>(null);
  const [status, setStatus] = useState<SaveStatus>({ kind: "idle" });
  const form = draft ?? {
    revision: path.revision,
    enabled: path.enabled,
    activate: false,
    dailyCap: toText(path.daily_cap),
    monthlyCap: toText(path.monthly_cap),
    dailyBudget: toText(path.daily_budget_usd),
    monthlyBudget: toText(path.monthly_budget_usd),
    estimate: path.est_cost_usd,
  };

  function edit(changes: Partial<PathDraft>) {
    setDraft({ ...form, ...changes });
    setStatus({ kind: "idle" });
  }

  async function save() {
    if (saving) return;
    const dailyCap = parseAdminCap(form.dailyCap);
    const monthlyCap = parseAdminCap(form.monthlyCap);
    if (dailyCap === undefined || monthlyCap === undefined) {
      setStatus({
        kind: "error",
        message: `Enter job caps as whole numbers from 0 to ${MAX_ADMIN_CAP}, or leave an unrestricted cap blank.`,
      });
      return;
    }

    setStatus({ kind: "saving" });
    const result = await onSave("/api/admin/cloud-paths", {
      id: path.id,
      expected_revision: form.revision,
      enabled: form.enabled,
      activate: form.activate,
      daily_cap: dailyCap,
      monthly_cap: monthlyCap,
      daily_budget_usd: usdValue(form.dailyBudget),
      monthly_budget_usd: usdValue(form.monthlyBudget),
      est_cost_usd: form.estimate.trim(),
    });
    if ("error" in result) {
      setStatus({ kind: "error", message: result.error });
      return;
    }
    setDraft(null);
    setStatus({ kind: "saved" });
  }

  function handleSubmit(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    void save();
  }

  const prefix = `path-${path.id}`;
  return (
    <form onSubmit={handleSubmit} className="space-y-4 rounded-2xl border border-white/10 bg-(--lc-step-1) p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-4">
        <h2 className="text-xl font-semibold">
          Path: {path.label} <span className="text-sm font-normal text-(--lc-dim)">({path.id})</span>
        </h2>
        <span className="text-sm text-(--lc-dim)">
          Provider: <span className="font-semibold text-(--lc-ink)">{path.provider}</span>
        </span>
        <span
          className={cn(
            "rounded-full px-2 py-0.5 text-xs font-semibold",
            path.is_active
              ? "bg-emerald-400/15 text-emerald-200"
              : path.enabled
                ? "bg-white/10 text-(--lc-ink)"
                : "bg-white/5 text-(--lc-dim)",
          )}
        >
          {path.is_active ? "Active" : path.enabled ? "Enabled" : "Disabled"}
        </span>
      </div>

      <label className="flex items-start gap-3 text-sm">
        <input
          type="checkbox"
          className="mt-1"
          checked={path.is_active || form.enabled}
          disabled={path.is_active || status.kind === "saving"}
          onChange={(e) => {
            edit({ enabled: e.target.checked });
          }}
        />
        <span>
          <span className="font-medium">Enabled</span>
          <span className="block text-xs text-(--lc-dim)">
            {path.is_active
              ? "The active path cannot be disabled. To stop Cloud AI admissions, turn on the pause in the global limits."
              : "Only an enabled path can be made active."}
          </span>
        </span>
      </label>

      {!path.is_active && (
        <label className="flex items-start gap-3 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={form.activate}
            disabled={status.kind === "saving"}
            onChange={(e) => {
              edit({ activate: e.target.checked });
            }}
          />
          <span>
            <span className="font-medium">Make this the active path on save</span>
            <span className="block text-xs text-(--lc-dim)">New Cloud AI jobs then use this path.</span>
          </span>
        </label>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          id={`${prefix}-daily-cap`}
          label="Daily job cap"
          hint="Empty: no daily job cap for this path. 0 admits no job on it."
          usage={<Usage label="Today" window={usage.day} />}
        >
          <input
            id={`${prefix}-daily-cap`}
            className={inputClass}
            inputMode="numeric"
            placeholder="no limit"
            value={form.dailyCap}
            disabled={status.kind === "saving"}
            onChange={(e) => {
              edit({ dailyCap: e.target.value });
            }}
          />
        </Field>
        <Field
          id={`${prefix}-monthly-cap`}
          label="Monthly job cap"
          hint="Empty: no monthly job cap for this path."
          usage={<Usage label="This month" window={usage.month} />}
        >
          <input
            id={`${prefix}-monthly-cap`}
            className={inputClass}
            inputMode="numeric"
            placeholder="no limit"
            value={form.monthlyCap}
            disabled={status.kind === "saving"}
            onChange={(e) => {
              edit({ monthlyCap: e.target.value });
            }}
          />
        </Field>
        <Field
          id={`${prefix}-daily-budget`}
          label="Daily budget (USD, estimated)"
          hint="Empty: no daily budget for this path."
          usage={<Usage label="Today" window={usage.day} />}
        >
          <input
            id={`${prefix}-daily-budget`}
            className={inputClass}
            inputMode="decimal"
            placeholder="no limit"
            value={form.dailyBudget}
            disabled={status.kind === "saving"}
            onChange={(e) => {
              edit({ dailyBudget: e.target.value });
            }}
          />
        </Field>
        <Field
          id={`${prefix}-monthly-budget`}
          label="Monthly budget (USD, estimated)"
          hint="Empty: no monthly budget for this path."
          usage={<Usage label="This month" window={usage.month} />}
        >
          <input
            id={`${prefix}-monthly-budget`}
            className={inputClass}
            inputMode="decimal"
            placeholder="no limit"
            value={form.monthlyBudget}
            disabled={status.kind === "saving"}
            onChange={(e) => {
              edit({ monthlyBudget: e.target.value });
            }}
          />
        </Field>
        <Field
          id={`${prefix}-estimate`}
          label="Estimated cost per job (USD)"
          hint="Snapshotted onto each job at admission; an edit affects future jobs only."
        >
          <input
            id={`${prefix}-estimate`}
            className={inputClass}
            inputMode="decimal"
            value={form.estimate}
            disabled={status.kind === "saving"}
            onChange={(e) => {
              edit({ estimate: e.target.value });
            }}
          />
        </Field>
      </div>

      <div className="flex items-center gap-4">
        <Button type="submit" variant="beam" disabled={saving}>
          Save {path.label}
        </Button>
        <StatusLine status={status} />
      </div>
    </form>
  );
}

export default function CloudAdminPanel({ initialState }: Props) {
  const [state, setState] = useState(initialState);
  const [saving, setSaving] = useState(false);

  // Serialize saves from this panel so an earlier response cannot replace a
  // newer policy snapshot. Other forms can still collect draft edits.
  const save: SavePolicy = async (url, body) => {
    setSaving(true);
    try {
      const result = await putJson(url, body);
      if ("state" in result) setState(result.state);
      return result;
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <EnvBanner state={state} />
      <p className="text-xs text-(--lc-dim)">
        Usage counts admitted jobs that are queued, running, done, or failed after being sent to the provider. USD
        totals are estimates (the per-job estimate at admission), not provider bills. As of{" "}
        {new Date(state.usage.as_of).toISOString().replace("T", " ").slice(0, 19)} UTC.
      </p>
      <GlobalForm state={state} saving={saving} onSave={save} />
      {state.paths.map((path) => (
        <PathForm key={path.id} path={path} state={state} saving={saving} onSave={save} />
      ))}
    </div>
  );
}
