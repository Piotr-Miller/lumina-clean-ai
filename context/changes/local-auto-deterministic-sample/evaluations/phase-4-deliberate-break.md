# local-auto-deterministic-sample — Phase 4 runs (spec, staged deliberate break)

The record Phase 4's row 4.2 asks `/rune-e2e` to keep (plan, Phase 4, Automated Verification).
Run 2026-12-26 on Fedora, local stack up, Playwright 1.62.1's Chromium 151.0.7922.34 (headless),
from the tree that became commit `be2bdfa` on master (branch commit `90e36d7`; HEAD then `537b61e`, now `4354392`, plus the four staged Phase 4 files). The
raw logs lived in the session's scratch directory and were not kept; the numbers below are copied
from them.

Each run: `npx playwright test tests/e2e/local-auto-exact-sample.spec.ts` with `.dev.vars` exported.
The `setup` project's sign-in counts as the second passed test.

| Step        | Time (local) | Tree                                                                                                                                                                                                    | Result                      |
| ----------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| 4.1 green   | 13:45        | Phase 4 files, production code unchanged                                                                                                                                                                | 2 passed (30.7 s)           |
| Break       | 13:46        | Phase 4 files staged; in `src/components/hooks/useAutoSample.ts` the line `createWorker: createAutoSampleWorker,` replaced by `createWorker: () => null,` (`sed -i`), so Auto takes the canvas fallback | 1 failed, 1 passed (38.7 s) |
| Restore     | 13:46        | `git checkout -- src/components/hooks/useAutoSample.ts`; `git diff --quiet` on it exit 0                                                                                                                | —                           |
| Green again | 13:46        | as 4.1                                                                                                                                                                                                  | 2 passed (32.4 s)           |
| Full suite  | 13:51        | commit `be2bdfa` (branch `90e36d7`), `npm run test:e2e`                                                                                                                                                 | 14 passed (1.5 min)         |

The red run failed on the slider assertion, for the reason the risk names:

```
Brightness (gamma) should show the exact sample's 1.4131947338630055, not the canvas estimate's 1.5643363997612063
Expected: 1.4131947338630055
Received: 1.5643363997612063
Received difference:   0.15114166589820077
```

Received equals the spec's own in-page canvas measurement exactly, so the harness check and the
app's fallback draw agree in this browser. The mutation was never committed.
