# Youtube recommendation logger
Rozszerzenie pomiarowe (Chrome/Edge, Manifest V3) do badania wpływu rekomendacji na wybory użytkownika w serwisie YouTube. Dwa tryby:

- **Pasywny**: obserwuje i zapisuje, co użytkownik zobaczył (impresje), co wybrał (kliknięcia) i jak zareagował (oglądanie, polubienia). Strony nie zmienia.
- **Aktywny**: dodatkowo wstawia do panelu bocznego przy filmie treści z puli badacza, spoza zainteresowań użytkownika, i zapisuje każdą taką decyzję.

Dane są zapisywane lokalnie w przeglądarce uczestnika. Wyjścia są dwa: ręczny eksport do pliku JSON z okna wtyczki oraz, gdy włączona jest wysyłka (`src/shared/config.ts`), partie danych wysyłane na serwer badacza (patrz sekcja „Wysyłka danych"). Wtyczka nie kontaktuje się z żadnym innym adresem.

## Uruchomienie

Wymagania: Node.js (LTS), Chrome lub Edge.

```bash
npm install
npm run build
```

Następnie `chrome://extensions` → Tryb dewelopera → Załaduj rozpakowane → folder `dist/`. Po każdej zmianie kodu lub puli: `npm run build` i odświeżenie wtyczki.

**Ważne:** po przeładowaniu wtyczki sesję zaczynaj na **świeżo otwartej karcie** YouTube. Karty otwarte wcześniej mają starą wersję skryptu.

## Pula treści (tryb aktywny)

Plik `src/active/pool.json`. Każda pozycja to:

```json
{ "contentId": "XXXXXXXXXXX", "title": "…", "channelName": "…", "category": "Education", "durationSec": 600 }
```

- `contentId`: 11 znaków z adresu filmu (część po `v=`).
- `category`: nazwa kategorii YouTube po angielsku, np. Music, Gaming, Education, Science & Technology. Musi być zapisana tak samo jak w danych wtyczki, bo na tej podstawie wykluczamy kategorie z profilu użytkownika.
- `durationSec`: długość filmu w sekundach.
- Dobór: losowanie spośród filmów z kategorii, których użytkownik nie oglądał. Kategorie nie mają równych szans, więc warto zrównoważyć liczbę filmów w kategoriach. Dobrze, żeby filmy z puli były podobne do natywnych pod względem długości, popularności i świeżości.
- Pierwsze 4 pozycje są **testowe** i trzeba je zastąpić własnymi.
- Błędne pozycje są pomijane, a konsola strony YouTube zgłasza liczbę uwag. Nieznana kategoria to ostrzeżenie, bo literówka sprawiłaby, że film byłby błędnie uznany za niezwiązany.

Parametry (liczba wstrzyknięć na stronę, pozycje, ziarno) są tymczasowo w `src/active/defaults.ts`.

## Okno wtyczki popup

Gdy nie ma aktywnego uczestnika, okno pokazuje tylko przycisk **Nowy uczestnik** (nadaje kod i czysty zapis). Zgody okno nie zbiera — jest zbierana osobno, na papierze. Po utworzeniu uczestnika okno przechodzi na ekran sterowania z:

- **wyborem trybu** (pasywny / aktywny) — zmienialnym tylko przy zatrzymanym nagrywaniu,
- **Rozpocznij / Zatrzymaj nagrywanie** — zatrzymanie to przerwa (np. na zmianę trybu), danych nie usuwa,
- **Wyślij dane na serwer** (gdy wysyłka włączona),
- **Eksportuj dane (JSON)**,
- **Zakończ badanie uczestnika** — z potwierdzeniem; zatrzymuje nagrywanie i czyści lokalną bazę oraz kolejkę wysyłki (koniec pracy z tą osobą),
- **Nowy uczestnik** — z potwierdzeniem; czyści dane poprzedniego uczestnika i nadaje nowy kod (wymóg „czystej pamięci" dla kolejnej osoby).

Oba działania czyszczące pytają przed wykonaniem, a gdy w kolejce są niewysłane rekordy — proponują najpierw wysyłkę. Dane wcześniej wysłane na serwer nie są usuwane. Nic nie zaczyna nagrywania samoczynnie.

**Eksport.** Plik JSON zawiera całą zawartość bazy (nie tylko ostatnią sesję): `participants`, `sessions`, `impressions`, `events`, `contents`, `injections` oraz wersję schematu. Nazwa pliku zawiera początek kodu uczestnika (`rcl_<8 znaków kodu>_<data>.json`), więc paczki można rozróżnić bez otwierania; pełny kod jest w danych.

## Struktura

```
src/
├── background/service-worker.ts   sesje, zgoda, filtr pól, zapis, metadane, eksport
├── content/
│   ├── index.ts                   punkt wejścia na stronie YouTube
│   ├── adapters/youtube.ts        cała wiedza o strukturze strony YouTube
│   ├── trackers/                  impressions, clicks, playback, likes
│   ├── selection.ts               powiązanie kliknięcia z oglądaniem
│   ├── metadata.ts                zapasowy odczyt tytułu i kanału z DOM
│   ├── injector.ts, tile.ts       tryb aktywny: wstawianie kafelków
├── active/                        algorytm doboru, pula (pool.json), parametry
├── shared/                        typy, narzędzia, eksport CSV
├── storage/db.ts                  IndexedDB
└── popup/                         okno: nowy uczestnik, tryb, start/stop, eksport, zakończenie
```

## Założenia i ograniczenia

- Czyste konto badawcze, przeglądarka z adblockiem (reklamy nie są rejestrowane).
- Obsługiwane: strona główna (impresje) i panel boczny przy filmie (impresje i wstrzykiwanie). Poza zakresem: Shorts, mini-gry, reklamy.
- Selektory zależą od aktualnej struktury YouTube i mogą wymagać poprawek. W `content/index.ts` jest przełącznik `ENABLE_DIAGNOSTICS` do diagnostyki selektorów.

## Ograniczenia wstrzykniętych kafelków (tryb aktywny)

- Kafelek wstrzyknięty jest **wstawiany przed** natywnym kafelkiem panelu bocznego (natywne przesuwają się w dół), nie nakłada się na żaden.
- Brak podglądu po najechaniu myszą (ruchoma miniatura) – to zachowanie YouTube, którego klon nie dziedziczy. **Założenie badania:** podgląd po najechaniu jest wyłączony w ustawieniach konta badawczego na wszystkie fazy, aby kafelki natywne i wstrzyknięte zachowywały się tak samo.
- Wiersz z wyświetleniami i wiekiem pojawia się tylko wtedy, gdy pozycja puli ma pola `viewsLabel` i `ageLabel` (tekst taki, jak pokazuje YouTube, np. `660 tys. wyświetleń`, `9 mies. temu`). Wartości są statyczne, więc z czasem się dezaktualizują; w pozycjach testowych są przybliżone.
- Kliknięcie wstrzykniętego kafelka powoduje pełne przeładowanie strony; łańcuch ekspozycja → wybór → reakcja jest zachowywany przez sessionStorage karty.
- Po przeładowaniu YouTube renderuje listę od nowa; wstrzyknięcie jest powtarzane (nowa runda), a nieudane są logowane w tabeli `injections` (np. `removed-after-insert`, `render-check-failed`).
- Pozycja 4 jest zwykle poza widocznym obszarem, więc często nie generuje ekspozycji.

- Znane, kosmetyczne: po kliknięciu wstrzykniętego kafelka strona przeładowuje się w całości, więc film na chwilę znika z panelu bocznego. Nie wpływa na dane.

## Rodzaje kafelków: filmy, miksy, playlisty

Panel boczny i strona główna pokazują też miksy (identyfikator zaczyna się od `RD`) i playlisty (`PL`, `UU` itd.). Tabela `impressions` ma kolumnę `contentKind` (`video`, `mix`, `playlist`, `other`); `contentId` jest dla nich identyfikatorem listy, nie filmu. Kliknięcie w taki kafelek zapisuje w `data_targetVideoId` film, który faktycznie się uruchomił, a oglądanie dziedziczy `impressionId`. Do analizy filmów i ich kategorii filtruj `contentKind = video`. Kafelki prowadzące na adres `/playlist?list=` (bez `/watch?v=`) nie są rejestrowane jako kliknięcia.

## Wysyłka danych do serwera

Dane są nadal zapisywane lokalnie, a dodatkowo wtyczka co minutę (i po zakończeniu sesji) wysyła nowe rekordy
do usługi z folderu `server/` (patrz `server/README.md`). Ustawienia: `src/shared/config.ts`
(`enabled`, `endpoint`, `studyCode`); są wbudowane w paczkę, uczestnik nie może ich zmienić.

- **Kolejka wychodząca.** Zapis rekordu i wpis w kolejce powstają w jednej transakcji bazy. Rekord opuszcza kolejkę dopiero po potwierdzeniu przez serwer. Przy braku sieci dane czekają lokalnie.
- **Bezpieczne powtórki.** Serwer nadpisuje rekord o tym samym identyfikatorze, więc ponowna wysyłka niczego nie dubluje. Rekord zmieniony w trakcie wysyłki (np. zamknięcie sesji) zostaje w kolejce do następnej partii.
- **Dane zebrane przed włączeniem wysyłki** trafiają do kolejki przy pierwszej wysyłce.
- **Dziennik stanu i ikona.** Ikona wtyczki: `REC` (nagrywanie), `…` (chwilowe problemy z wysyłką), `!` (3 nieudane próby z rzędu albo błąd zapisu lokalnego). Okno wtyczki przy problemie z wysyłką pokazuje jeden komunikat („Nie można połączyć się z serwerem. Kliknij »Wyślij dane teraz«”) i przycisk wysyłki; przy błędzie zapisu lokalnego krótki komunikat o tym (teksty w `src/shared/health.ts`). Na stronie YouTube nie pojawiają się żadne komunikaty.
- **Co widzi badacz.** Razem z każdą partią idzie raport stanu (kody błędów i liczniki, bez treści): `GET /v1/status` pokazuje, który uczestnik przestał wysyłać dane albo zgłasza błędy.
- **Błędy zapisu.** Zdarzenia, których nie udało się zapisać, wracają do bufora (do 500) i zapis jest powtarzany; koniec oglądania i pełny bufor zapisują się od razu.

Ograniczenia prototypu: wspólny kod badania zamiast osobnych tokenów, brak szyfrowania poza HTTPS, brak kopii przyrostowej do folderu Pobrane, stały klucz wtyczki nieustawiony (zmiana folderu, z którego ładujesz wtyczkę, tworzy nową pustą bazę).

## Dodawanie filmów do puli 

Pula jest budowana z pliku `tools/pool-linki.txt`: jedna linia = jeden film, wystarczy sam link
(`watch?v=...`, `youtu.be/...` albo 11-znakowy identyfikator). Opcjonalnie po średnikach: kategoria
(nadpisanie tej z YouTube) i fragment oczekiwanego tytułu, który chroni przed pomyłką w linku.

```
node tools/build-pool.mjs --dry-run     # sprawdza i pokazuje raport, nic nie zapisuje
node tools/build-pool.mjs               # zapisuje src/active/pool.json
npm run build                           # potem zbuduj wtyczkę i ją przeładuj
```

Tytuł, kanał, kategoria, długość, wyświetlenia i wiek pobiera z YouTube jedno z dwóch źródeł:
- **YouTube Data API** (`--zrodlo api`): oficjalne, wymaga darmowego klucza w zmiennej `YOUTUBE_API_KEY`
  (Google Cloud → włączyć „YouTube Data API v3" → utworzyć klucz API).
- **yt-dlp** (`--zrodlo ytdlp`): program do zainstalowania, nie wymaga klucza. To narzędzie firm trzecich;
  jego użycie warto odnotować w pracy.

Bez `--zrodlo` narzędzie wybiera API, gdy jest klucz, a w przeciwnym razie yt-dlp. Jeśli jakiekolwiek
źródło zgłosi błąd, plik `pool.json` nie jest zmieniany (chyba że użyjesz `--pomin-bledy`).
Kategorie z YouTube zgadzają się z tymi, które raportuje odtwarzacz, więc profil użytkownika i pula
porównują się poprawnie. Wyświetlenia i wiek to teksty z chwili pobrania i starzeją się.
Testy narzędzia: `npm run test:pool` (na danych symulowanych; z prawdziwym YouTube nie było uruchamiane).



```
mongosh "mongodb://127.0.0.1:27017/rcl_research" tools/zapytania-mongo.js
```
Te same powiązania jako zapytania agregujące po stronie MongoDB.
