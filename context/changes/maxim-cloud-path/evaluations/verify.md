# maxim-cloud-path — blind verification result

- **Part 1, one-call vs rated:** HOLDS — one-call preferred or tied on 8 of 8 (6 required); one-call fidelity loss: none.
- **Part 2, exposure alone vs Bread:** EXPOSURE ALONE PASSES — control-full preferred or tied 8 of 8 against bread-auto and 8 of 8 against bread-fixed (6 required against each); control-full fidelity loss: none.
- **Part 3, denoise at Bread's size:** NO CONSISTENT PREFERENCE — maxim-gamma preferred on 1, tied on 7, control preferred on 0; maxim-gamma fidelity loss: none.

Written by `scripts/spikes/maxim-recipe-blind.py score`; the rules are in `evaluations/verify-sealed.md`. `treatment-*` means the first-named arm was preferred.

| Photo  | Comparison                  | Preference       | Treatment fidelity | Reference fidelity |
| ------ | --------------------------- | ---------------- | ------------------ | ------------------ |
| S17-01 | control-full vs bread-auto  | treatment-clear  | none               | significant        |
| S17-01 | control-full vs bread-fixed | treatment-clear  | none               | significant        |
| S17-01 | maxim-gamma vs control-full | tie              | none               | none               |
| S17-01 | one-call vs maxim-gamma     | treatment-slight | none               | none               |
| S17-02 | control-full vs bread-auto  | treatment-clear  | none               | significant        |
| S17-02 | control-full vs bread-fixed | treatment-clear  | none               | minor              |
| S17-02 | maxim-gamma vs control-full | tie              | none               | none               |
| S17-02 | one-call vs maxim-gamma     | tie              | none               | none               |
| S17-03 | control-full vs bread-auto  | treatment-clear  | none               | significant        |
| S17-03 | control-full vs bread-fixed | treatment-slight | none               | none               |
| S17-03 | maxim-gamma vs control-full | tie              | none               | none               |
| S17-03 | one-call vs maxim-gamma     | tie              | none               | none               |
| S17-04 | control-full vs bread-auto  | treatment-clear  | none               | significant        |
| S17-04 | control-full vs bread-fixed | treatment-clear  | none               | significant        |
| S17-04 | maxim-gamma vs control-full | treatment-slight | none               | none               |
| S17-04 | one-call vs maxim-gamma     | treatment-slight | none               | none               |
| S17-05 | control-full vs bread-auto  | treatment-clear  | none               | significant        |
| S17-05 | control-full vs bread-fixed | treatment-clear  | none               | significant        |
| S17-05 | maxim-gamma vs control-full | tie              | none               | none               |
| S17-05 | one-call vs maxim-gamma     | treatment-slight | none               | none               |
| S17-06 | control-full vs bread-auto  | treatment-slight | none               | minor              |
| S17-06 | control-full vs bread-fixed | treatment-slight | none               | minor              |
| S17-06 | maxim-gamma vs control-full | tie              | none               | none               |
| S17-06 | one-call vs maxim-gamma     | tie              | none               | none               |
| S17-07 | control-full vs bread-auto  | treatment-clear  | none               | significant        |
| S17-07 | control-full vs bread-fixed | treatment-slight | none               | minor              |
| S17-07 | maxim-gamma vs control-full | tie              | none               | none               |
| S17-07 | one-call vs maxim-gamma     | treatment-slight | none               | none               |
| S17-21 | control-full vs bread-auto  | treatment-clear  | none               | severe             |
| S17-21 | control-full vs bread-fixed | treatment-clear  | none               | significant        |
| S17-21 | maxim-gamma vs control-full | tie              | none               | none               |
| S17-21 | one-call vs maxim-gamma     | treatment-slight | none               | none               |

## Crops and reasons

Pixels of the shown size, half-open `[x, x+w) × [y, y+h)`.

- S17-01, bread-auto side of control-full vs bread-auto: x 19, y 42, 1478×933 — za mocne rozjasnienie
- S17-01, bread-fixed side of control-full vs bread-fixed: x 13, y 19, 1507×1003 — za mocne rozjasnienie
- S17-02, bread-auto side of control-full vs bread-auto: x 8, y 16, 1508×859 — za mocne rzojaśnienie
- S17-03, bread-auto side of control-full vs bread-auto: x 7, y 10, 1512×1010 — za mocne rozjasnienie
- S17-04, bread-auto side of control-full vs bread-auto: x 33, y 32, 1461×1075 — za mocne rozjasnienie
- S17-04, bread-fixed side of control-full vs bread-fixed: x 16, y 22, 1497×1116 — za mocne rozjasnienie
- S17-05, bread-auto side of control-full vs bread-auto: x 46, y 57, 1066×1425 — za mocne rozjasnienie
- S17-05, bread-fixed side of control-full vs bread-fixed: x 11, y 6, 1117×1512 — za mocne rozjasnienie
- S17-07, bread-auto side of control-full vs bread-auto: x 14, y 11, 585×556 — za mocne rozjasnienie
- S17-21, bread-auto side of control-full vs bread-auto: x 2, y 11, 1503×986 — za mocne rozjasnienie
- S17-21, bread-fixed side of control-full vs bread-fixed: x 1, y 2, 612×567 — za mocne rozjasnienie
