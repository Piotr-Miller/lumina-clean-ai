---
change_id: sunburst-beta-privacy
title: "Privacy notice and 7-day result retention before the Sunburst beta"
status: archived
outcome: completed
created: 2026-12-06
updated: 2026-12-06
archived_at: 2026-12-06T17:54:13Z
archive_commit: b66dd24
sync: none
---

## Notes

— Before opening the public Sunburst beta: add a /privacy notice (controller placeholder, contact privacy@luminacleanai.com; processors Supabase eu-west-3, Cloudflare, OpenAI (30-day abuse-monitoring retention, no training), Replicate, Resend eu-west-1, Sentry; cookies sb-* and lc-last-activity; deletion by email request within 30 days) with a site-wide footer link; extend the hourly reaper to delete result.* images older than 7 days; update the FAQ retention copy for both paths; document the manual account-deletion procedure in production-config.md. Owner decisions 2026-12-06: privacy page first, contact privacy@luminacleanai.com, results deleted after 7 days, account deletion by email request.

2026-12-06: owner decision — controller named on /privacy as "Piotr Miller, Poland"; plan.md Phase 2 prerequisite.
2026-12-06: Sentry region read from the live bundle's DSN host (ingest.de.sentry.io → EU, Frankfurt); the owner confirms it in Sentry settings at 3.5.
2026-12-06: owner decision — /privacy uses the owner's own wording; controller line "Piotr Miller, Poland" only (no address or NIP); transfers: SCCs in OpenAI's DPA (owner executes it before the beta), Cloudflare's DPF statement, no agreement with Replicate stated openly; Sentry free plan → error reports 30 days. plan.md Phase 3 Overview; production-config.md §9.
2026-12-06: owner decision after an external review of /privacy — Bread stays off until a Replicate DPA exists (page says so; owner unticks bread `enabled`); controller line kept as name + country + e-mail; Cloudflare sentence states DPF + SCCs in "our agreement", so the owner accepts Cloudflare's DPA before the beta. Session cookie confirmed: `sb-*` set by the SSR client (src/lib/supabase.ts:41-45), browser client persistSession:false. plan.md Phase 3 Overview; production-config.md §9.
2026-12-06: owner decision — signing OpenAI's DPA is recommended, not a beta prerequisite (its DPA is incorporated into the Services Agreement); Cloudflare's DPA needs no action (incorporated into the Self-Serve Subscription Agreement). plan.md Phase 3 Overview; production-config.md §9.
