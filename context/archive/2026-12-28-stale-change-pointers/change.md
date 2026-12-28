---
change_id: stale-change-pointers
title: "Repoint live references to archived changes at their archive folders"
status: archived
outcome: completed
created: 2026-12-28
updated: 2026-12-28
archived_at: 2026-12-28T19:02:41Z
archive_commit: 73c4faf
sync: none
---

## Notes

Repoint the references to context/changes/<id>/ whose change has since been archived to its context/archive/<date>-<id>/ folder, outside the immutable archives. After the 2026-12-26 scan (PR #428) about 40 archived change ids were still referenced from live files — foundation docs, source and test comments, fixtures — and several of those references are made-up ids in fixtures (x, old, gpt26-*, probe-impl-review) that are not real changes and must stay. Owner decision 2026-12-28: open this as its own change. Push, merge and spend still need the owner.
