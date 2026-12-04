<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: Cloud AI Provider Seam Implementation Plan

- **Plan**: [plan.md](../plan.md)
- **Scope**: Phase 1 (phases 1–5)
- **Session**: fresh
- **Base**: `43b75d22a344b1bb243d8e6c6808a6b240a338f2` (merge-base z `master`)
- **Head**: `de255ec51261015d8178006aefebef9889035e2a`
- **Worktree**: included(`context/changes/cloud-ai-provider-seam/plan.md`, wyłącznie istniejące wpisy Progress dla 1.1–1.4)
- **Checks ran at**: `de255ec51261015d8178006aefebef9889035e2a`
- **Manual acceptance**: 1 of 1 confirmed (`1.4 current` według `acceptance-state.sh`)
- **Date**: 2026-12-04
- **Verdict**: NEEDS ATTENTION
- **Findings**: 0 critical, 2 warnings, 2 observations

## Verdicts

| Dimension           | Verdict |
| ------------------- | ------- |
| Plan Adherence      | PASS    |
| Scope Discipline    | PASS    |
| Safety & Quality    | WARNING |
| Architecture        | PASS    |
| Pattern Consistency | WARNING |
| Success Criteria    | WARNING |

Lokalny wynik **GO** ma pokrycie w odczycie `pg_net` i w logach zapisu. Cztery wymagane próby zwróciły 202 i pozostawiły skorelowane wpisy `done`. Kontrola z opóźnieniem 2500 ms przekroczyła limit 2000 ms. Ostrzeżenia dotyczą ponownego użycia runnera.

## Findings

### F1 — Runner może uruchomić zwykły `/start` na podłączonym lokalnym stosie

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — szybka decyzja, poprawka o małym zasięgu
- **Dimension**: Safety & Quality
- **Location**: [`scripts/spikes/waituntil-probe.sql:22`](../../../../scripts/spikes/waituntil-probe.sql#L22)
- **Detail**: Komentarz zapowiada, że trigger nic nie zrobi dla rekordu próby. `INSERT` tworzy jednak zwykłe zadanie `queued` na ścieżce `bread`. Gdy Vault zawiera oba niepuste ustawienia webhooka, istniejący trigger zleca wywołanie `/start` obok ręcznego wywołania sondy. Przy włączonym pipeline i skonfigurowanym dostawcy może to rozpocząć prawdziwe przetwarzanie. Odczyt lokalnej bazy wykazał aktywny trigger i zero odpowiadających mu wpisów Vault. Zapisany przebieg opisuje ten sam warunek. [INSERT zadania](../../../../scripts/spikes/waituntil-probe.sql#L49) · [Warunek w triggerze](../../../../supabase/migrations/20260608120000_jobs_webhook_vault.sql#L32) · [Warunek w `/start`](../../../../supabase/functions/enhance/index.ts#L284)
- **Fix**: Przed pierwszym zapisem przerwij próbę z komunikatem, jeśli standardowy enqueue webhook jest skonfigurowany. Opisz brak tego połączenia jako warunek uruchomienia runnera.
- **Decision**: FIXED (owner, 2026-12-04, "Wszystkie jak proponuję"). The runner aborts before any write when Vault holds `edge_function_url` or `db_webhook_secret`, raising an exception under `ON_ERROR_STOP`. The precondition is documented in the header. Verified in a rolled-back transaction: the guard passes on an unwired stack and raises once a secret is staged.

### F2 — Powtórzony marker może zaliczyć cudzy zapis `done`

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — szybka decyzja, poprawka o małym zasięgu
- **Dimension**: Success Criteria
- **Location**: [`scripts/spikes/waituntil-probe.sql:68`](../../../../scripts/spikes/waituntil-probe.sql#L68)
- **Detail**: Odpowiedź HTTP jest filtrowana według bieżącego `request_id`, a wiersze `done` wyłącznie według markera podanego przez operatora. Tabela dopuszcza powtórzenie markera, a przykład polecenia podaje stałą wartość. Po przerwanym sprzątaniu drugi przebieg może pokazać nowe 202 obok starego `done`, nawet jeśli nowe zadanie niczego nie zapisało. W zachowanych logach markery czterech wymaganych przypadków są rozłączne i powiązane z odpowiedziami 2–5. [Definicja tabeli](../../../../scripts/spikes/waituntil-probe.sql#L32) · [Odczyt wyników](../../../../scripts/spikes/waituntil-probe.sql#L74)
- **Fix**: Nadaj każdemu wywołaniu identyfikator z gwarancją unikalności w tabeli logu i użyj go do powiązania `requested`, odpowiedzi oraz `done`.
- **Decision**: FIXED (owner, 2026-12-04). Added a unique index on `(marker, step)`, so a reused marker fails at the `requested` insert. Verified in a rolled-back transaction, which raised a duplicate-key error.

### F3 — W repozytorium brakuje dowodu wykonania `deno check`

- **Severity**: ℹ️ OBSERVATION
- **Impact**: 🏃 LOW — szybka decyzja, poprawka o małym zasięgu
- **Dimension**: Success Criteria
- **Location**: [`evaluations/waituntil-probe.md:51`](../evaluations/waituntil-probe.md#L51)
- **Detail**: Progress oznacza 1.2 jako wykonane. Tymczasowy log `p1-check.txt` zawiera `Check supabase/functions/waituntil-probe/index.ts` i nie zawiera diagnostyki błędów. Wersja Deno użyta do tego polecenia i status wyjścia nie są zapisane w repozytorium. Plan przewiduje usunięcie sondy, więc z samego `de255ec` kolejny recenzent nie odtworzy sprawdzenia ani nie skontroluje dokładnej implementacji abortu 1500 ms i sprawdzenia bearera. [Kryterium 1.2](../plan.md#phase-1-waituntil-probe-under-a-pg_net-call)
- **Fix**: Dodaj do śladu dowodowego polecenie sprawdzające typy i zachowany wynik. Wersję Deno i kod wyjścia zapisz, jeśli są dostępne w oryginalnym logu wykonania.
- **Decision**: FIXED (owner, 2026-12-04). `evaluations/waituntil-probe.md` § Type check records the command, Deno 2.9.8, exit 0, the probe's own `deno.json` and why the check cannot be re-run from `de255ec`.

### F4 — Brief i research nadal podają wcześniejszy stan próby i limitu

- **Severity**: ℹ️ OBSERVATION
- **Impact**: 🏃 LOW — szybka decyzja, poprawka o małym zasięgu
- **Dimension**: Pattern Consistency
- **Location**: [`plan-brief.md:100`](../plan-brief.md#L100), [`research.md:38`](../research.md#L38)
- **Detail**: Brief wciąż opisuje lokalne `waitUntil` jako niepotwierdzone. Research przedstawia 2000 ms jako obowiązujący domyślny limit triggera, choć lokalny katalog podaje 5000 ms, runner wymusza 2000 ms, a domyślna wartość na hoście pozostaje niezweryfikowana. Obie informacje są rozstrzygnięte dokładniej w planie i w zapisie próby. [Zapis próby](../evaluations/waituntil-probe.md#environment)
- **Fix**: Dodaj datowane odsyłacze do wyniku lokalnego i opisz 2 s jako cel odpowiedzi użyty w próbie.
- **Decision**: FIXED (owner, 2026-12-04). Dated 2026-12-04 pointers added in `plan-brief.md` (Open Risks: GO locally, not hosted) and `research.md` (local default 5000 ms; 2 s is the response target).

## Review Notes

- **Bookkeeping in diff**: `change.md`, `evaluations/waituntil-probe.md`, `plan-brief.md`, `plan.md`, `research.md`, `reviews/plan-review.md` w `context/changes/cloud-ai-provider-seam/`.
- **1.1 — wykonano ponownie**. `npx --no-install supabase status` zwróciło 0. Narzędzie zgłosiło zatrzymane `imgproxy`, `edge_runtime` i `pooler`. Lokalna baza odpowiadała na odczyt przez `psql`.
- **1.2 — sprawdzono historyczny log**. `p1-check.txt` kończy się wpisem `Check supabase/functions/waituntil-probe/index.ts`. Źródło i wpis konfiguracyjny usunięto zgodnie z planem. Status wyjścia nie jest dostępny w tym logu. Sprawdzenia typów nie można uruchomić z zapisanego commitu.
- **1.3 — sprawdzono zapis wykonania i odczytano bazę**. `serve.log` wskazuje Edge Runtime `1.74.2` i potwierdza kolejne zapisy. W lokalnym `net._http_response` żądania 2–5 nadal mają `202` oraz `timed_out = f`. Tymczasowy log `probe-runs.txt` zawiera odpowiadające im wiersze `requested` i `done`, odpowiednio po około 10,04 s, 40,05 s, 60,11 s i 11,56 s. W ciepłej próbie odpowiedź 202 poprzedziła upload, a podpisanie obiektu trwało 1533 ms. Żądanie 6 ma `timed_out = t` bez kodu HTTP po około 2000,2 ms. Odczyt katalogu potwierdził `pg_net` 0.20.4 i domyślne 5000 ms. Odczyt potwierdził też usunięcie tabeli pomocniczej oraz brak pozostałych zadań i obiektów `probe/`. `functions serve` i pełnego runnera nie uruchamiano ponownie, ponieważ faza celowo usunęła funkcję używaną w próbie.
- **Zakres wniosku**. Zapis dotyczy lokalnego Edge Runtime z polityką `per_worker`. Opóźnienie kontrolne sprawdza limit narzucony przez `pg_net`. Działanie abortu Data API po 1500 ms pozostaje do sprawdzenia w fazie 3. Weryfikacja hostowanego runtime przypada na zmianę Sunburst. [Dokumentacja zadań w tle](https://supabase.com/docs/guides/functions/background-tasks) · [Dokumentacja `pg_net`](https://supabase.com/docs/guides/database/extensions/pg_net#http_post)
- **Zakres zmian**. Runner i zapis odpowiadają zakresowi fazy. `git diff --check 43b75d2 de255ec` przeszedł. Brak zmiany w migracjach, konfiguracji funkcji, kodzie `enhance` i workflow wdrożenia. Sprawdzono 37 z 41 wpisów `lessons.md` pasujących do etapu review.
- **Mutation check**. Pominięto. Zmienił się lokalny runner SQL, a zachowanie produkcyjnych modułów z mapy ryzyk test-planu nie zmieniło się w tej fazie.
