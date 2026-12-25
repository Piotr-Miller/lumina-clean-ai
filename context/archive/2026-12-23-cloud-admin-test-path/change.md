---
change_id: cloud-admin-test-path
title: "Admins can test a Cloud AI path the public does not use"
status: archived
outcome: completed
created: 2026-12-23
updated: 2026-12-25
archived_at: 2026-12-25T21:21:41Z
archive_commit: 175c403
sync: none
---

## Notes

Owner request 2026-12-23: a maintainer (uuid in `ADMIN_USER_IDS`) should be able to test MAXIM on production without pausing Cloud for everyone and without activating it for the public (Replicate has no DPA yet, so `maxim` stays disabled for users).

Owner decisions 2026-12-23 (asked by the Lead):

- **Mechanism**: a new "admin test path" setting in `/admin/cloud`. An admin sees the enhance page as if that path were active, while the public keeps the active path. The database admits a job on the test path only from an admin.
- **Enabled**: the admin test path works even when the path is `enabled = false`, so `maxim` stays disabled for the public and cannot be activated by one accidental tick. `enabled` keeps meaning "may be activated for the public".
- **Caps**: test jobs count toward the global caps and the path's caps, exactly as any job does today.

Follows the dark rollout of `maxim-cloud-path` (not yet archived; Phase 9 blocked on the Replicate DPA).

2026-12-24: owner decision — Phase 1's migration check runs as `npx supabase migration up --local` on the existing local stack, never `db reset` (it would wipe local accounts); plan.md Phase 1 Success Criteria.
2026-12-24: Lead decision (owner-delegated) — impl review 575dca9 F1–F5 accepted and fixed: the chroma gate follows the shown path; plan.md Definitions, Phase 2 and Addenda.
2026-12-24: the owner confirmed manual rows 1.5, 2.5, 3.5, 4.3 and 5.4 in session (checked 2026-12-24), recorded at master 7c7ff86, whose surfaces are identical to the inspected material. For 3.5 the Lead proposed checking `/admin/cloud` on production (the same `CloudAdminPanel.tsx` as master) in place of the local stack the row names; the Lead had set and cleared the test path there during the hosted smoke.
