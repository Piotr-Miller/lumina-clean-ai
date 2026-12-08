# Kolejne kroki (stan na 2026-12-08)

Produkcja: master `29a8702`, CI zielone. **Cloud AI otwarty od 2026-12-06** jako publiczna beta Sunburst
(GPT-Image-2.6 przez OpenAI): env `CLOUD_DAILY_CAP` nieustawiony, pauza w bazie wyłączona, Bread wyłączony,
Sunburst ograniczony do 3 zadań dziennie i 30 miesięcznie w `/admin/cloud`.

## Teraz

1. **`cloud-error-message-leak`** (status `new`): od otwarcia bety użytkownik naprawdę widzi surowy tekst
   błędu (`Signal timed out.`, HTML strony 502), także z nowej ścieżki OpenAI. Następny krok:
   `/rune-plan cloud-error-message-leak`; w planie: czy `start_failed` dostaje osobny komunikat.

## Zrobione 2026-11-25 – 2026-12-08

- **`gpt-image-26-wider`**: werdykt **FAIL** (7 z 16 par co najmniej remis, wymagane 8;
  [`verdict.md`](context/archive/2026-11-21-gpt-image-26-wider/evaluations/verdict.md)). Decyzja właściciela
  2026-11-25: Sunburst idzie na produkcję mimo FAIL. #373, archiwum 2026-11-25.
- **`cloud-ai-paths-admin`**: limity Cloud AI w bazie (globalne i per ścieżka, dzień i miesiąc, liczba i
  USD), panel `/admin/cloud` dla `ADMIN_USER_IDS`.
- **`cloud-ai-provider-seam`**: rejestr dostawców i wspólny rdzeń start/completion w Edge Function.
- **`gpt-image-26-sunburst-delivery`**: druga ścieżka Cloud (`sunburst`, dostawca `openai`), zgoda per
  zdjęcie, ostrzeżenie o zmienionej treści; pilot 10 wyników na produkcji, werdykt „continue”.
- **`sunburst-beta-privacy`**: strona `/privacy`, usuwanie wyników po 7 dniach; beta otwarta 2026-12-06.
- **`finder-novita-gone`**: finder code-reviewera przekierowany na venice, deepinfra, z-ai.
- **`replicate-instructir-smoke`**: 2026-12-08 dwie predykcje `mv-lab/instructir` na S17-04 (4032 × 3024)
  padły z E1001 po ~22 s pracy, bez wyniku, koszt ~$0,01. Zarchiwizowane jako `abandoned`
  (`context/archive/2026-12-06-replicate-instructir-smoke/`). Na Replicate nie ma udokumentowanego
  następcy Bread; produkcję przez Replicate i tak blokuje brak DPA.

Holdout `s17-v2` (12 zdjęć walidacyjnych) nadal nieotwarty. 21 płatnych wyników GPT/NAFNet z S-19 leży
w `test-photos/private/s19/`. Narzędzia `scripts/s20/` mają na sztywno starą ścieżkę `context/changes/…`
(jak `scripts/s19/` po S-19) — przed ponownym `gate.py --audit` trzeba ją poprawić.

## Czekało na wynik kroku 1 S-20

- **`local-jev-gate`** ([#348](https://github.com/Piotr-Miller/lumina-clean-ai/issues/348)), Parked: Jev
  jako bramka „już dobre, nie ruszaj” i chooser dla Local. Nadal blokada dostawcy: TypeSafe nie ma obrazów
  w produkcji (sito S1, sprawdzone ponownie 2026-11-25 dla Jev 1.14: nadal „Dreamer-ready”). S-20 nie dało
  siły odszumiania do wyboru. Nowe fakty (Box, limity, koszt) i drugi kandydat — strażnik zmienionej
  treści dla wdrożenia GPT — zapisane w `context/changes/local-jev-gate/change.md`.
- **`local-engine-ceiling`** (#188) i druga połowa S-18 (rozdzielczość wyniku Cloud): zależą teraz od
  decyzji produktowej o Cloud (Sunburst jest na produkcji od 2026-12-06).

## CI — co obserwować

- **#343** (flaka north-star): **zamknięte 2026-11-05**. Przyczyna: esm.sh zwracał inne bajty `tslib` niż
  w `deno.lock`, edge runtime padał, `/callback` czekał do timeoutu. Poprawka #356 (supabase-js przez `npm:`);
  potem 6/6 pełnych runów `e2e` zielonych. Przy nawrocie: reopen + artefakt `playwright-report` → `edge-logs/`.
  Kandydat na później: sonda gotowości nadal przyjmuje 502.
- **#352** (brak miejsca na dysku przy ładowaniu obrazów Supabase): pomiar z #353 to 79G wolnego ze 145G,
  więc hipoteza „obrazy trzymane podwójnie” jest prawdopodobnie błędna. Przy następnej awarii odczytać z
  logu linię `disk before load: … free of …` i dopisać do #352. Jeśli dysk mały → usunąć preinstalowane
  narzędzia runnera (`/usr/share/dotnet`, `/usr/local/lib/android`, `/opt/ghc`).
- **Docs-only skip działa** (#344): PR zmieniający tylko `context/` → `integration`/`e2e` ~1 min z
  `Docs-only scope: true`. Od #357 także sam `temp_steps.md` (dopasowanie dokładne, nie prefiks).
  Push na master zawsze biegnie w pełni. `AGENTS.md` i inne pliki poza listą celowo NIE są pomijane.
- Padnięty `e2e` na master → deploy pominięty, alarm się odpala. Procedura: `gh run rerun <id> --failed`.

## Kolejka

- **`developer-feedback`** (#182), **`premium-max-tier`** (#61), **`premium-retinexformer-enhancement`**:
  status `new`, bez terminu.
- **Opcjonalnie:** `/rune-lesson` z regułą o wyborze zdjęć do akceptacji spoza holdoutu.

## Zrobione 2026-11-03 – 2026-11-04

| PR / issue | Co                                                                      |
| ---------- | ----------------------------------------------------------------------- |
| #342       | foldery zmian `cloud-classical-denoise` i `local-jev-gate`              |
| #344       | `integration`/`e2e` pomijają ciężkie kroki na PR-ach tylko z `context/` |
| #345       | `AGENTS.md`: poprawny opis wykluczeń `ai-review`                        |
| #346       | logi edge runtime i Kong w artefakcie przy porażce `e2e`                |
| #347, #348 | issue'y S-20 i Jev (treść #347 zaktualizowana o decyzje)                |
| #349       | wiersz S-20 w roadmapie, Jev w Parked, mapowanie issue'ów               |
| #350, #351 | decyzje właściciela dla kroku 1 i definicja istotnej straty wierności   |
| #352, #353 | issue o braku miejsca + usuwanie archiwów po `docker load` i linie `df` |
| #343, #352 | komentarze z dowodami (trzecie wystąpienie flaki; pomiar 79G/145G)      |
| #354       | `temp_steps.md` w stanie na 2026-11-04                                  |
| #356       | supabase-js przez `npm:` — przyczyna #343 (integrity check na esm.sh)   |
| #357       | `temp_steps.md` pomijany przez ciężkie kroki CI                         |
| #343       | komentarz z przyczyną i poprawką; issue zamknięte 2026-11-05            |
| gałęzie    | 28 zmergowanych gałęzi usuniętych lokalnie i na GitHubie                |

S-19 (`cloud-model-comparison`, #271): zarchiwizowane 2026-11-03 jako „stopped before validation”,
issue zamknięte. Wynik: `context/archive/2026-09-28-cloud-model-comparison/evaluations/outcome.md`.

## Stan lokalny (do pamiętania)

- Lokalny stack Supabase jest zatrzymany. Zostały 3 wolumeny podmana (`supabase_db_*`, `supabase_storage_*`,
  `supabase_edge_runtime_*`). Przed następnym `npx supabase start` trzeba je usunąć
  (skill `run-local-stack`, landmine 2).
- `supabase/functions/` i `src/` mają etykietę SELinux `container_file_t`. Cofnięcie: `restorecon -R supabase/ src/`.
- `.dev.vars` i `supabase/functions/.env` są wygenerowane lokalnie dla E2E (gitignored).
- `wrangler` jest zalogowany na tej maszynie (2026-10-28).
- Zmergowane gałęzie usunięte 2026-11-04 (lokalnie i na GitHubie). Zostały celowo, bo nie mają PR-a albo PR
  był zamknięty bez merge'u: `feat/cloud-model-comparison` (historia porzuconego `s19-v1`), `feat/finder-glm-5-3`,
  `feat/finder-glm-5-3-high`, `feat/finder-model-swap`, `feat/finder-serialization-outage`, `feat/finder-sonnet`,
  `feat/finder-sonnet-effort` (tylko na GitHubie), `feat/finder-verification`. Rebase-merge zmienia SHA, więc
  `git branch -d` odmawia na zmergowanych gałęziach; potrzebne `git branch -D`.
  **Stan na 2026-11-18:** na GitHubie z tej listy zostały tylko `feat/finder-glm-5-3` i
  `feat/finder-glm-5-3-high` (ich archiwa są tylko na tych gałęziach). Pozostałe mogą istnieć lokalnie
  na Fedorze — sprawdzić `git branch` tam, zanim cokolwiek zostanie usunięte.
- **Windows:** uwagi o podmanie/SELinux wyżej dotyczą tylko maszyny z Linuksem.
- S-20: w `test-photos/private/s20/` leżą stare syntetyczne zestawy `synthetic-*-20261105t221729` (sprzed ekranu
  pieczęci) — do usunięcia ręcznie. Zestawy z `publish` też są tylko syntetyczne.
