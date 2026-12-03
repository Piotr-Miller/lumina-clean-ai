<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: Cloud AI Caps in the Database + Owner Admin Panel (Bread only)

- **Plan**: `context/changes/cloud-ai-paths-admin/plan.md`
- **Scope**: Phase 1 (phases 1–5)
- **Session**: fresh
- **Base**: 698eb918c5b087e7e2083a8d02f3891bfe0516e0 (merge-base)
- **Head**: f6347aafb58474bc03be93c2dd0013fd411f7dcd
- **Worktree**: included(context/changes/cloud-ai-paths-admin/plan.md)
- **Checks ran at**: f6347aafb58474bc03be93c2dd0013fd411f7dcd
- **Manual acceptance**: 2 of 2 confirmed
- **Date**: 2026-12-02
- **Verdict**: REJECTED
- **Findings**: 1 critical, 2 warnings, 5 observations

## Verdicts

| Dimension           | Verdict |
| ------------------- | ------- |
| Plan Adherence      | WARNING |
| Scope Discipline    | PASS    |
| Safety & Quality    | FAIL    |
| Architecture        | PASS    |
| Pattern Consistency | WARNING |
| Success Criteria    | PASS    |

## Findings

### F1 — Integracja może nadpisać politykę Cloud w docelowej bazie

- **Severity**: ❌ CRITICAL
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: `tests/jobs.rls.test.ts:150–187`, `tests/env.ts:13–24`
- **Detail**: `beforeEach` używa klienta z `SUPABASE_URL` i kluczem `service_role`. Wskazany projekt dostaje aktywny Bread, zdjętą pauzę, milionowe limity i wyłączone budżety. `afterAll` zapisuje wartości seed, więc wcześniejsza konfiguracja przepada także po prawidłowym zakończeniu testów. `--local` ogranicza tylko polecenia SQL z `privilegedQuery`. Plan wymaga tymczasowego stosu. Zależność od adresu i poświadczeń potwierdzono w kodzie. Weryfikacja korzystała wyłącznie z nowego lokalnego stosu.
- **Fix**: Wyznacz adres i klucze z lokalnego stosu CLI dla tego checkoutu albo porównaj z nim podany adres przed utworzeniem klienta testowego. Umieść kontrolę przed zapisami zarówno w setupie, jak i w cleanupie.
  - Strength: Obejmuje zdalny adres i przypadek dwóch różnych lokalnych stosów, gdy SQL i Data API celują w różne bazy.
  - Tradeoff: Suite staje się jawnie zależny od stosu CLI z bieżącego checkoutu, zgodnie z kontraktem nowych fixture’ów.
  - Confidence: HIGH — każdy zapis suite’u przez Data API używa klienta z `tests/env.ts`, a operacje SQL osobno wskazują `--local`.
  - Blind spot: Uruchomienie na docelowym stosie nadal odtwarza seed. Stos przeznaczony do testów musi być tymczasowy.
- **Decision**: FIXED — `tests/env.ts` sprawdza adres przed utworzeniem klienta i korzysta z adresu raportowanego przez lokalne CLI; siblings: `tests/helpers/test-users.ts` i `scripts/f01-smoke.ts` używają tego klienta, a fixture E2E ogranicza zmianę globalnej polityki przez `--local`; reopened: none

### F2 — Testy pomijają globalny miesięczny budżet i rozdzielenie użycia ścieżek

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: `tests/jobs.rls.test.ts:127`, `tests/jobs.rls.test.ts:1026`, `supabase/migrations/20261127120000_cloud_paths_and_db_caps.sql:261`
- **Detail**: Plan na linii 111 wymaga testu dla każdego poziomu. Jedyny test granicy miesięcznego budżetu ustawia `cloud_paths.monthly_budget_usd`. `cloud_settings.global_monthly_budget_usd` ma we wszystkich fixture’ach `null`. Oczekiwania na dodatnich limitach ścieżki także pracują na danych jednej ścieżki. Zastąpienie jej sumy sumą globalną może dać ten sam wynik.
- **Fix**: Dodaj przypadek z naliczonym zadaniem innej ścieżki. Zademonstruj przyjęcie przy wolnym limicie ścieżki i odmowę `monthly_budget` po włączeniu wyczerpanego globalnego budżetu przy dowolnym budżecie ścieżki, który wciąż dopuszcza zgłoszenie.
- **Decision**: FIXED — test z zadaniem Bread i aktywną drugą ścieżką sprawdza odmowę poniżej globalnej granicy oraz przyjęcie na granicy; siblings: przypadek ustawia też oba limity liczby zadań oraz budżet miesięczny aktywnej ścieżki; reopened: 1.5

### F3 — Nowe zapytania fixture’ów nie uruchamiają się przez npm na Windows

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Pattern Consistency
- **Location**: `tests/jobs.rls.test.ts:201`, `tests/README.md:56`
- **Detail**: `privilegedQuery` uruchamia `npx` przez `execFile` bez powłoki. Standardowa instalacja npm na Windows używa `npx.cmd`, którego ta funkcja nie uruchamia. Dotyczy to nowych przypadków z brakiem konfiguracji, tymczasową ścieżką i zegarem po blokadzie, także przy udokumentowanym uruchomieniu z PowerShell. Zweryfikowano kontrakt Node.js. Przebieg testów odbył się na Linuksie. [Dokumentacja Node.js](https://nodejs.org/download/release/v24.22.2/docs/api/child_process.html#spawning-bat-and-cmd-files-on-windows)
- **Fix**: Uruchom przypięty plik JS z pola `bin` pakietu `supabase` przez `process.execPath`, zachowując oddzielne argumenty i brak powłoki.
- **Decision**: FIXED — `privilegedQuery` uruchamia plik JS przez Node; siblings: `tests/env.ts` używa tego samego pliku dla `status`, pozostałe wywołania CLI odbywają się z powłoki; reopened: none

### F4 — Uprawnienia modyfikacji polityki zależą od domyślnych grantów projektu

- **Severity**: 👁️ OBSERVATION
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: `supabase/migrations/20261127120000_cloud_paths_and_db_caps.sql:115–125`
- **Detail**: Komentarz deklaruje brak `INSERT` i `DELETE` dla `service_role`. Migracja dodaje `SELECT` i `UPDATE`, a istniejące domyślne granty tej roli pozostają. Na stosie testowym `has_table_privilege` zwróciło `false` dla obu operacji na obu tabelach. Dokumentacja Supabase opisuje istniejące projekty, w których nowe tabele dziedziczą oba prawa i `TRUNCATE`. Projektowe uprawnienia hostingu pozostały poza weryfikacją. Ogólna lekcja w `context/foundation/lessons.md:5–10` zaleca zachowanie domyślnych uprawnień tej roli. [Dokumentacja Supabase](https://supabase.com/docs/guides/api/securing-your-api#default-privileges)
- **Fix A ⭐ Recommended**: Uzgodnij jawny wyjątek dla obu tabel polityki, zawęź ich ACL dla `service_role` do `SELECT, UPDATE` i dodaj sprawdzenie uprawnień.
  - Strength: Egzekwuje opisany kontrakt na obu wariantach domyślnych uprawnień.
  - Tradeoff: Wymaga decyzji właściciela o wyjątku od lekcji i ponownej weryfikacji migracji.
  - Confidence: HIGH — istniejące wywołania używają na tych tabelach SELECT i UPDATE, a fixture’y do operacji właściciela korzystają z lokalnego CLI.
  - Blind spot: Brak odczytu ACL hostowanego projektu.
- **Fix B**: Opisz dziedziczenie grantów w migracji, jeśli reguła dodawania ścieżek przez migrację ma obowiązywać na poziomie aplikacji.
  - Strength: Zgodność opisu z działaniem migracji i ogólną lekcją.
  - Tradeoff: Uprawniony klient może wykonywać dodatkowe operacje na projektach z szerszymi grantami.
  - Confidence: HIGH — dostępne operacje nadal zależą od konfiguracji uprawnień projektu.
  - Blind spot: Brak odczytu ACL hostowanego projektu.
- **Decision**: FIXED — Fix A; zatwierdzony wyjątek w migracji, potwierdzony testem efektywnych uprawnień; siblings: `cloud_settings` i `cloud_paths` objęte jednym zestawem grantów, `jobs` zachowuje uprawnienia potrzebne do wykonania RPC; reopened: 1.6

### F5 — Ograniczenia kwot dopuszczają wartość NaN

- **Severity**: 👁️ OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: `supabase/migrations/20261127120000_cloud_paths_and_db_caps.sql:62–83`, `supabase/migrations/20261127120000_cloud_paths_and_db_caps.sql:254–265`
- **Detail**: W PostgreSQL `numeric` dopuszcza `NaN` także przy podanej precyzji. Warunek `>= 0` akceptuje tę wartość. Zapisany przez uprawnionego operatora budżet `NaN` przyjmuje każdą skończoną sumę, ponieważ porównanie `suma > budżet` jest wtedy fałszywe. Ten sam typ pozwala zapisać nieliczbowy koszt na ścieżce i w migawce zadania. Projektowany formularz ma własną walidację, a ograniczenie dotyczy także konfiguracji zapisanej bezpośrednio w bazie. [Dokumentacja PostgreSQL 17](https://www.postgresql.org/docs/17/datatype-numeric.html#DATATYPE-NUMERIC-DECIMAL)
- **Fix**: Wyklucz `NaN` w ograniczeniach budżetów i estymat, zachowując `NULL` dla opcjonalnych budżetów.
- **Decision**: FIXED — ograniczenia i testy obejmują wszystkie sześć pól; siblings: oba budżety globalne, oba budżety ścieżki, estymata ścieżki i migawka zadania; reopened: none

### F6 — Test handlera przepuszcza usunięcie sprzątania przed limitem

- **Severity**: 👁️ OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: `src/lib/services/cloud-create-job.handler.ts:150–151`
- **Detail**: Stryker nie wykrył usunięcia wywołania `sweepStalePendingJobsForOwner` w handlerze. To połączenie ryzyk #3 i #5 z `context/foundation/test-plan.md`. Plan fazy 1 wymaga zachowania sprzątania przed sprawdzeniem limitu. Porzucone własne zadanie sprzed uruchomienia modelu może zajmować ostatnie miejsce, a od zgłoszenia oczekujemy zwolnienia go i usunięcia źródła. Osobne testy helpera i cyklicznego sprzątania nie wiążą tego zachowania z wejściem API.
- **Fix**: Dodaj test wejścia API, w którym porzucone zadanie tego użytkownika zajmuje ostatnie miejsce, a jedno nowe zgłoszenie usuwa źródło poprzedniego, zwalnia miejsce i dostaje 200.
- **Decision**: FIXED — test handlera sprawdza status 200, zmianę starego zadania na `failed` i usunięcie źródła; siblings: niezależny cykliczny reaper ma istniejące testy integracyjne; reopened: none

### F7 — Nowe zadanie ma updated_at wcześniejsze niż created_at

- **Severity**: 👁️ OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: `supabase/migrations/20261127120000_cloud_paths_and_db_caps.sql:268–280`
- **Detail**: Migracja zapisuje `created_at` z zegara po uzyskaniu blokady, a `updated_at` z domyślnego `now()` liczonego od startu transakcji. Kolejka z oczekiwaniem na blokadę może utrzymywać różnicę rzędu sekund do pierwszej aktualizacji. Obecna ścieżka sprzątania opiera się na `created_at`.
- **Fix**: Zainicjalizuj obie kolumny tym samym `v_now` i rozszerz test zegara po blokadzie o porównanie wartości.
- **Decision**: FIXED — RPC ustawia oba czasy z `v_now`; siblings: wywołania Worker i smoke korzystają z tego samego RPC, test po blokadzie porównuje obie kolumny; reopened: none

### F8 — Odmowa przyjęcia pozostawia konto skryptu smoke

- **Severity**: 👁️ OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: `scripts/spikes/d1-live-submit.ts:64–84`, `scripts/spikes/d1-live-submit.ts:125–129`
- **Detail**: Skrypt tworzy potwierdzone konto przed RPC. Nowe limity i domyślna pauza powodują przewidzianą odmowę, która rzuca wyjątek przed blokiem sprzątającym. Każda taka próba pozostawia konto testowe w docelowym projekcie. Skrypt `f01-smoke.ts` sprząta swój stan w `finally`.
- **Fix**: Przenieś usuwanie konta do `finally` i czyść w tym samym bloku tylko ścieżki należące do rzeczywiście utworzonego zadania.
- **Decision**: FIXED — `finally` sprząta obiekty zadania i konto, a usunięcie konta kasuje powiązane wiersze przez FK; siblings: `scripts/f01-smoke.ts` i `scripts/spikes/d1-retention-check.ts` mają istniejące bloki `finally`; reopened: none

## Review Notes

- **Bookkeeping in diff**: `context/changes/cloud-ai-paths-admin/{change.md,frame.md,plan-brief.md,plan.md,reviews/plan-review.md}`.
- Zastosowano 36 z 40 wpisów z `lessons.md`. Przejrzano 17 plików wdrożeniowych. Jedyna lokalna zmiana w zakresie rewizji dotyczyła wpisów Progress i akceptacji. Potwierdzono jeden klucz blokady, granice UTC, zapis ceny na zadaniu, utrzymanie domyślnej pauzy i mapowanie odpowiedzi Worker–klient. Komunikat miesięczny dociera do UI przez `cloud-upload.client.ts` i `useCloudSubmit`.
- W checkoutcie tymczasowym zmieniono konfigurację lokalną Supabase na osobny identyfikator projektu i porty. Worker działał pod workerd, a Edge Function obsługiwała stub z wyłączonym dostawcą. Weryfikacja nie miała połączenia z produkcją.
- **1.1** `npx supabase db reset --local` — exit 0. Zastosowano `20261127120000_cloud_paths_and_db_caps.sql`.
- **1.2** `npm test` — exit 0, 565 testów w 34 plikach, w tym 53 w `jobs.rls.test.ts`. `npm run test:e2e` — exit 0, 8 testów po sprawdzeniu `fixture_ok: true`, w tym stubbed Cloud, chroma i ścieżka timeout.
- **1.3** `npm run typecheck` — exit 0, `tsc --noEmit`.
- **1.4** `npm run format:check` — exit 0, `All matched files use Prettier code style!`.
- **1.5 i 1.6** `acceptance-state.sh` — exit 0, oba wpisy `current` z `accepted at f6347aafb58474bc03be93c2dd0013fd411f7dcd`. W komentarzu testów zapisano po 10/10 wykrytych naruszeń dla obu testów bez blokady i 10/10 przejść z blokadą. W tym przeglądzie ponownie uruchomiono testy z blokadą i odczytano zapis kontroli negatywnej.
- **Mutacje** `npx stryker run --mutate 'src/lib/services/cloud-create-job.handler.ts,src/lib/services/photo-job.service.ts:77-166'` z czystym plikiem wyników — exit 0, 59 zabitych, 7 ocalałych, 7 bez pokrycia. Wybrany zakres obejmuje ryzyko #2 na wejściu handlera, #3 w przekazywaniu decyzji o limicie oraz #5 w zachowanym wywołaniu sprzątania. SQL nie jest objęty narzędziem. F6 opisuje ocalałą mutację obejmującą efekt biznesowy. Pozostałe ocalałe mutacje dotyczą formatowania nagłówka i treści odpowiedzi na istniejących ścieżkach błędu, etykiety logu i równoważnego warunku przed `Set.has`. Brak pokrycia dotyczył istniejącego parsowania błędnego JSON oraz obsługi wyjątku z najlepszego możliwego sprzątania.

## Weryfikacja poprawek 2026-12-02

- Właściciel zatwierdził zalecane poprawki F1–F8, w tym wyjątek dla grantów obu tabel polityki. Poprawki są w lokalnym drzewie roboczym.
- Reset tymczasowej bazy do migracji `20260828120000` i ponowne zastosowanie zmienionej migracji przeszły. Przed aktualizacją ustawiono w tej bazie domyślne `GRANT ALL` na nowe tabele dla `service_role`. Test potwierdził skuteczne ograniczenie dostępu do `SELECT` i `UPDATE` na obu tabelach.
- `npm test` — 569 przejść, w tym 57 w `jobs.rls.test.ts`. W trybie negatywnym moduł odrzucił zdalny adres i port drugiego lokalnego stosu na etapie ładowania, przed uruchomieniem fixture’ów.
- Test F6 w tymczasowym checkoutcie zwrócił 429 po usunięciu wywołania sprzątania. Po przywróceniu wywołania przeszedł z 200 i potwierdził usunięcie obiektu.
- Skrypt D1 uruchomiony na wstrzymanym lokalnym Cloud zwrócił oczekiwaną odmowę `paused`, a w bazie pozostało 0 kont tego skryptu.
- `npm run test:e2e` — 8 przejść na workerd, dostawca testowy. `npm run typecheck`, `npm run lint` i `npm run format:check` — exit 0. ESLint zgłosił 102 ostrzeżenia i zero błędów. Weryfikacja miała miejsce na Linuksie.
- Akceptacje 1.5 i 1.6 otwarto ponownie. Ich poprzednie rewizje są zapisane w `change.md`.
