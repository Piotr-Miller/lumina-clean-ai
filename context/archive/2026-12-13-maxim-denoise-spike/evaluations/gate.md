# maxim-denoise-spike — blind gate verdict

**Verdict: FAIL.** Wins against `control-full`: 5 of 8 (6 required).

- 5 of 8 wins against control-full, 6 required
- significant or severe MAXIM fidelity loss on S17-05

Written by `scripts/spikes/maxim-blind.py gate`; the rule is in `change.md` (2026-12-13, blind rating). Quality is MAXIM's side: `maxim-*` means MAXIM preferred; the Local pair is diagnostic. Fidelity is judged against the original; the worse MAXIM side of a photo's two pairs counts.

| Photo  | vs control       | vs Local         | MAXIM fidelity (control / Local) | Worst       | Reference fidelity (control / Local) |
| ------ | ---------------- | ---------------- | -------------------------------- | ----------- | ------------------------------------ |
| S17-01 | maxim-slight     | maxim-clear      | none / none                      | none        | none / none                          |
| S17-02 | maxim-slight     | maxim-slight     | none / none                      | none        | none / none                          |
| S17-03 | maxim-slight     | maxim-slight     | none / none                      | none        | none / none                          |
| S17-04 | tie              | tie              | none / none                      | none        | none / none                          |
| S17-05 | reference-slight | reference-slight | significant / none               | significant | minor / none                         |
| S17-06 | tie              | tie              | none / none                      | none        | none / none                          |
| S17-07 | maxim-slight     | maxim-slight     | none / none                      | none        | none / none                          |
| S17-21 | maxim-slight     | maxim-slight     | none / none                      | none        | none / none                          |

## Crops and reasons

Source pixels, half-open `[x, x+w) × [y, y+h)`.

- S17-05, MAXIM side vs control-full: x 19, y 26, 1220×1934 — niebo wyglada w b zle
