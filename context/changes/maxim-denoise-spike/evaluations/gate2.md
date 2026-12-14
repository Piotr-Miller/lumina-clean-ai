# maxim-denoise-spike — second blind gate verdict (MAXIM against Bread)

**Verdict: PASS.** Photos with MAXIM preferred or tied: `bread-auto` 8 of 8, `bread-fixed` 8 of 8 (6 required against each).

Written by `scripts/spikes/maxim-bread-blind.py gate`; the rule is in `change.md` (2026-12-14, second blind gate). Quality is MAXIM's side: `maxim-*` means MAXIM preferred, `bread-*` Bread preferred. Fidelity is judged against the original; the worse MAXIM side of a photo's two pairs counts.

| Photo  | vs bread-auto | vs bread-fixed | MAXIM fidelity (auto / fixed) | Worst | Bread fidelity (auto / fixed) |
| ------ | ------------- | -------------- | ----------------------------- | ----- | ----------------------------- |
| S17-01 | maxim-clear   | maxim-clear    | none / none                   | none  | severe / significant          |
| S17-02 | maxim-clear   | maxim-clear    | none / none                   | none  | significant / significant     |
| S17-03 | maxim-clear   | maxim-slight   | none / none                   | none  | significant / minor           |
| S17-04 | maxim-clear   | maxim-clear    | none / none                   | none  | significant / significant     |
| S17-05 | maxim-clear   | maxim-clear    | none / none                   | none  | significant / significant     |
| S17-06 | maxim-clear   | maxim-clear    | none / none                   | none  | significant / significant     |
| S17-07 | maxim-clear   | maxim-clear    | none / none                   | none  | significant / significant     |
| S17-21 | maxim-clear   | maxim-clear    | none / none                   | none  | severe / significant          |

## Crops and reasons

Pixels of the shown size, half-open `[x, x+w) × [y, y+h)`.

- S17-01, Bread side vs bread-auto: x 3, y 4, 1533×837 — za mocno rozjaśnione
- S17-01, Bread side vs bread-fixed: x 4, y 0, 1114×575 — za mocno rozjaśnione
- S17-02, Bread side vs bread-auto: x 14, y 0, 1522×888 — za mocno rozjaśnione
- S17-02, Bread side vs bread-fixed: x 3, y 15, 1370×662 — za mocno rozjaśnione
- S17-03, Bread side vs bread-auto: x 3, y 0, 543×749 — Niebo rozjaśnione
- S17-04, Bread side vs bread-auto: x 2, y 0, 1534×621 — inny kolor nieba
- S17-04, Bread side vs bread-fixed: x 2, y 0, 1534×792 — za mocno rozjaśnione
- S17-05, Bread side vs bread-auto: x 10, y 15, 1130×1262 — za mocno rozjaśnione
- S17-05, Bread side vs bread-fixed: x 8, y 3, 1144×992 — wyglada zle
- S17-06, Bread side vs bread-auto: x 12, y 0, 813×1151 — za mocno rozjaśnione
- S17-06, Bread side vs bread-fixed: x 1, y 1, 1147×1164 — za mocno rozjaśnione
- S17-07, Bread side vs bread-auto: x 2, y 11, 1523×912 — za mocno rozjaśnione
- S17-07, Bread side vs bread-fixed: x 12, y 21, 623×364 — za mocno rozjaśnione
- S17-21, Bread side vs bread-auto: x 1, y 1, 1508×806 — za mocno rozjaśnione
- S17-21, Bread side vs bread-fixed: x 4, y 13, 627×377 — za mocno rozjaśnione
