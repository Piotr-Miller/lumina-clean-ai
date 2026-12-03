import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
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

/** The global form as sent: a required cap may still be empty, and the server says so. */
type SettingsFormBody = Omit<UpdateCloudSettingsRequest, "global_daily_cap" | "global_monthly_cap"> & {
  global_daily_cap: number | null;
  global_monthly_cap: number | null;
};

type SaveStatus = { kind: "idle" } | { kind: "saving" } | { kind: "saved" } | { kind: "error"; message: string };

const ZERO_WINDOW: CloudUsageWindow = { jobs: 0, usd: "0.0000" };

const inputClass =
  "w-full rounded-lg border border-white/15 bg-(--lc-step-2) px-3 py-2 text-sm text-(--lc-ink) placeholder-white/30 focus:outline-none focus:ring-2 focus:ring-cyan-300/50";

/** Form text for a nullable value: empty means "no limit". */
function toText(value: number | string | null): string {
  return value === null ? "" : String(value);
}

/** A cap field: empty → null (only where allowed), otherwise an integer the server validates. */
function capValue(text: string): number | null {
  const trimmed = text.trim();
  return trimmed === "" ? null : Number(trimmed);
}

/** A USD field stays a string end to end; empty → null. */
function usdValue(text: string): string | null {
  const trimmed = text.trim();
  return trimmed === "" ? null : trimmed;
}

async function putJson(url: string, body: unknown): Promise<{ state: CloudAdminState } | { error: string }> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    return { error: "The request did not reach the server. Nothing was saved." };
  }
  let payload: unknown = null;
  try {
    payload = await res.json();
  } catch {
    // fall through to the generic message below
  }
  if (res.ok && payload !== null) return { state: payload as CloudAdminState };
  const message = (payload as { error?: { message?: string } } | null)?.error?.message;
  return { error: message ?? `The server answered ${res.status}. Nothing may have been saved; reload to check.` };
}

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
  if (status.kind === "saving") return <span className="text-sm text-(--lc-dim)">Saving…</span>;
  if (status.kind === "saved") return <span className="text-sm text-emerald-300">Saved.</span>;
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
          Every submission gets the maintenance message, whatever the settings below say. Change the Worker secret to
          lift this pause.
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

function GlobalForm({ state, onSaved }: { state: CloudAdminState; onSaved: (next: CloudAdminState) => void }) {
  const { settings, usage } = state;
  const [paused, setPaused] = useState(settings.paused);
  const [dailyCap, setDailyCap] = useState(String(settings.global_daily_cap));
  const [monthlyCap, setMonthlyCap] = useState(String(settings.global_monthly_cap));
  const [dailyBudget, setDailyBudget] = useState(toText(settings.global_daily_budget_usd));
  const [monthlyBudget, setMonthlyBudget] = useState(toText(settings.global_monthly_budget_usd));
  const [status, setStatus] = useState<SaveStatus>({ kind: "idle" });

  async function save() {
    setStatus({ kind: "saving" });
    const body: SettingsFormBody = {
      paused,
      // Required caps: an empty field is sent as null and the server refuses it
      // with a readable message, rather than silently becoming 0 here.
      global_daily_cap: capValue(dailyCap),
      global_monthly_cap: capValue(monthlyCap),
      global_daily_budget_usd: usdValue(dailyBudget),
      global_monthly_budget_usd: usdValue(monthlyBudget),
    };
    const result = await putJson("/api/admin/cloud-settings", body);
    if ("error" in result) {
      setStatus({ kind: "error", message: result.error });
      return;
    }
    setStatus({ kind: "saved" });
    onSaved(result.state);
  }

  function handleSubmit(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    void save();
  }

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
          checked={paused}
          onChange={(e) => {
            setPaused(e.target.checked);
          }}
        />
        <span>
          <span className="font-medium">Pause Cloud AI (database)</span>
          <span className="block text-xs text-(--lc-dim)">
            While paused, every submission gets the maintenance message. This is the way to stop admissions.
          </span>
        </span>
      </label>
      {settings.paused && (
        <p className="rounded-lg bg-amber-400/10 px-3 py-2 text-sm text-amber-100">
          The database pause is on: no Cloud AI job is admitted.
        </p>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          id="global-daily-cap"
          label="Daily job cap"
          hint="Required. 0 admits no job today."
          usage={<Usage label="Today" window={usage.global.day} />}
        >
          <input
            id="global-daily-cap"
            className={inputClass}
            inputMode="numeric"
            value={dailyCap}
            onChange={(e) => {
              setDailyCap(e.target.value);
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
            value={monthlyCap}
            onChange={(e) => {
              setMonthlyCap(e.target.value);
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
            value={dailyBudget}
            onChange={(e) => {
              setDailyBudget(e.target.value);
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
            value={monthlyBudget}
            onChange={(e) => {
              setMonthlyBudget(e.target.value);
            }}
          />
        </Field>
      </div>

      <div className="flex items-center gap-4">
        <Button type="submit" variant="beam" disabled={status.kind === "saving"}>
          Save global limits
        </Button>
        <StatusLine status={status} />
      </div>
    </form>
  );
}

function PathForm({
  path,
  state,
  onSaved,
}: {
  path: CloudPathAdmin;
  state: CloudAdminState;
  onSaved: (next: CloudAdminState) => void;
}) {
  const usage = state.usage.paths[path.id] ?? { day: ZERO_WINDOW, month: ZERO_WINDOW };
  const [enabled, setEnabled] = useState(path.enabled);
  const [activate, setActivate] = useState(false);
  const [dailyCap, setDailyCap] = useState(toText(path.daily_cap));
  const [monthlyCap, setMonthlyCap] = useState(toText(path.monthly_cap));
  const [dailyBudget, setDailyBudget] = useState(toText(path.daily_budget_usd));
  const [monthlyBudget, setMonthlyBudget] = useState(toText(path.monthly_budget_usd));
  const [estimate, setEstimate] = useState(path.est_cost_usd);
  const [status, setStatus] = useState<SaveStatus>({ kind: "idle" });

  async function save() {
    setStatus({ kind: "saving" });
    const body: UpdateCloudPathRequest = {
      id: path.id,
      enabled,
      activate,
      daily_cap: capValue(dailyCap),
      monthly_cap: capValue(monthlyCap),
      daily_budget_usd: usdValue(dailyBudget),
      monthly_budget_usd: usdValue(monthlyBudget),
      est_cost_usd: estimate.trim(),
    };
    const result = await putJson("/api/admin/cloud-paths", body);
    if ("error" in result) {
      setStatus({ kind: "error", message: result.error });
      return;
    }
    setStatus({ kind: "saved" });
    setActivate(false);
    onSaved(result.state);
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
          checked={enabled}
          disabled={path.is_active}
          onChange={(e) => {
            setEnabled(e.target.checked);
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
            checked={activate}
            onChange={(e) => {
              setActivate(e.target.checked);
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
            value={dailyCap}
            onChange={(e) => {
              setDailyCap(e.target.value);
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
            value={monthlyCap}
            onChange={(e) => {
              setMonthlyCap(e.target.value);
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
            value={dailyBudget}
            onChange={(e) => {
              setDailyBudget(e.target.value);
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
            value={monthlyBudget}
            onChange={(e) => {
              setMonthlyBudget(e.target.value);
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
            value={estimate}
            onChange={(e) => {
              setEstimate(e.target.value);
            }}
          />
        </Field>
      </div>

      <div className="flex items-center gap-4">
        <Button type="submit" variant="beam" disabled={status.kind === "saving"}>
          Save {path.label}
        </Button>
        <StatusLine status={status} />
      </div>
    </form>
  );
}

export default function CloudAdminPanel({ initialState }: Props) {
  const [state, setState] = useState(initialState);
  // A save answers with the fresh state; keying the forms on it resets every
  // field to what the database now holds (including another form's effects,
  // such as an activation that moved the active flag).
  const [version, setVersion] = useState(0);

  function handleSaved(next: CloudAdminState) {
    setState(next);
    setVersion((v) => v + 1);
  }

  return (
    <div className="space-y-6">
      <EnvBanner state={state} />
      <p className="text-xs text-(--lc-dim)">
        Usage counts admitted jobs that are queued, running, done, or failed after reaching the model. USD totals are
        estimates (the per-job estimate at admission), not provider bills. As of{" "}
        {new Date(state.usage.as_of).toISOString().replace("T", " ").slice(0, 19)} UTC.
      </p>
      <GlobalForm key={`global-${version}`} state={state} onSaved={handleSaved} />
      {state.paths.map((path) => (
        <PathForm key={`${path.id}-${version}`} path={path} state={state} onSaved={handleSaved} />
      ))}
    </div>
  );
}
