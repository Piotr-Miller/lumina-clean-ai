---
change_id: cloud-e2e-teardown-guards
title: "Cloud E2E specs restore only what they changed, and refuse a live dispatch"
status: archived
outcome: completed
created: 2026-12-23
updated: 2026-12-25
archived_at: 2026-12-25T21:21:07Z
archive_commit: 534d01d
sync: none
---

## Notes

Close the three review follow-ups queued by maxim-cloud-path (context/changes/maxim-cloud-path/follow-ups/review-fixes.md, owner decision 2026-12-23): a shared E2E helper that restores only the cloud_paths rows a cloud spec changed and reports every teardown error (adopt in sunburst-generative-edit and maxim-denoise-path); a read-only preflight that hard-fails a cloud spec unless Vault holds no edge_function_url or db_webhook_secret (adopt in north-star-cloud-result, chroma-postpass-on, sunburst-generative-edit and maxim-denoise-path); and per-thumb names in src/components/ui/slider.tsx. Predecessor: maxim-cloud-path. Owner asked the Lead on 2026-12-23 to run it autonomously; push, merge and spend still need the owner.

Predecessor: maxim-cloud-path

2026-12-24: send intent send:review resolved not-delivered by the owner

2026-12-24: manual acceptance recorded at master `099a582a364d19e8e6d62827e2a71e997e1566f2` (PR #420 rebase-merged). 1.5 confirmed by the owner on 2026-12-23 (surface unchanged since). 2.6 and 3.6 confirmed on 2026-12-23 and re-confirmed by the owner on 2026-12-24 for the messages the review fixes added after that (the `.dev.vars` refusals; the teardown timeout and late-rejection lines).
