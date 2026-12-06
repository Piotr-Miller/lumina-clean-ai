---
change_id: sunburst-beta-privacy
title: "Privacy notice and 7-day result retention before the Sunburst beta"
status: implementing
created: 2026-12-06
updated: 2026-12-06
archived_at: null
---

## Notes

— Before opening the public Sunburst beta: add a /privacy notice (controller placeholder, contact privacy@luminacleanai.com; processors Supabase eu-west-3, Cloudflare, OpenAI (30-day abuse-monitoring retention, no training), Replicate, Resend eu-west-1, Sentry; cookies sb-* and lc-last-activity; deletion by email request within 30 days) with a site-wide footer link; extend the hourly reaper to delete result.* images older than 7 days; update the FAQ retention copy for both paths; document the manual account-deletion procedure in production-config.md. Owner decisions 2026-12-06: privacy page first, contact privacy@luminacleanai.com, results deleted after 7 days, account deletion by email request.

2026-12-06: owner decision — controller named on /privacy as "Piotr Miller, Poland"; plan.md Phase 2 prerequisite.
2026-12-06: Sentry region read from the live bundle's DSN host (ingest.de.sentry.io → EU, Frankfurt); the owner confirms it in Sentry settings at 3.5.
