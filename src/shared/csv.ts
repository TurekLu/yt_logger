import type { ExportBundle, TrackedEvent } from "./types";
import { ALLOWED_EVENT_DATA_KEYS } from "./utils";

interface Column {
  name: string;
  description: string;
  freeText?: boolean;
}

type TableName = "participants" | "sessions" | "impressions" | "events" | "contents" | "injections";

export interface ExportFile {
  name: string;
  content: string;
  mime: string;
}

const DATA_KEY_DESCRIPTIONS: Record<string, string> = {
  currentTime: "play/pause/seek: pozycja odtwarzania w sekundach",
  watchedSeconds: "watch_end: faktycznie obejrzane sekundy (bez przewiniętych fragmentów)",
  duration: "watch_end: długość filmu w sekundach",
  completed: "watch_end: true, jeśli odtwarzacz doszedł do końca filmu",
  endReason:
    "watch_end: powód zakończenia: ended, navigation (przejście do innego filmu bez przeładowania), unload (zamknięcie lub przeładowanie strony) lub stopped (zatrzymano nagrywanie)",
  surface: "click: powierzchnia, z której kliknięto (home, sidebar, endscreen, search, other)",
  position: "click: pozycja kafelka wśród widocznych kafelków z filmami, od 0",
  hadImpression: "click: czy kliknięty film miał wcześniej zarejestrowaną impresję",
  targetVideoId:
    "click: ID filmu, do którego prowadzi kliknięty kafelek; wypełnione tylko dla miksów i playlist (contentId to wtedy ID listy)",
  active: "like/dislike: true = ocena ustawiona, false = cofnięta, puste = nie udało się odczytać"
};

// Kolumny data_* powstają z białej listy pól, więc nowe pole dodane do białej
// listy pojawi się w CSV automatycznie.
const DATA_COLUMNS: Column[] = [...ALLOWED_EVENT_DATA_KEYS].map((key) => ({
  name: `data_${key}`,
  description: DATA_KEY_DESCRIPTIONS[key] ?? ""
}));

const TABLES: Record<TableName, Column[]> = {
  participants: [
    { name: "participantId", description: "Losowy identyfikator uczestnika, niepowiązany z kontem" },
    { name: "consentTimestamp", description: "Moment udzielenia zgody (ms epoch UTC)" },
    { name: "consentVersion", description: "Wersja zgody" },
    { name: "extensionVersion", description: "Wersja wtyczki" }
  ],
  sessions: [
    { name: "sessionId", description: "Identyfikator sesji" },
    { name: "participantId", description: "Uczestnik" },
    { name: "mode", description: "passive lub active" },
    { name: "startTime", description: "Początek sesji (ms epoch UTC)" },
    { name: "endTime", description: "Koniec sesji (ms epoch UTC); puste = sesja niezamknięta" },
    { name: "deviceType", description: "Typ urządzenia" }
  ],
  impressions: [
    { name: "impressionId", description: "Identyfikator ekspozycji" },
    { name: "sessionId", description: "Sesja" },
    { name: "timestamp", description: "Moment, w którym kafelek stał się widoczny (ms epoch UTC)" },
    {
      name: "contentId",
      description: "Identyfikator kafelka: dla contentKind=video ID filmu, dla mix i playlist ID listy"
    },
    {
      name: "contentKind",
      description: "Rodzaj kafelka: video, mix (automatyczna lista), playlist lub other. Do analizy filmów używaj contentKind=video"
    },
    { name: "surface", description: "home, sidebar, endscreen, search lub other" },
    {
      name: "position",
      description: "Kolejność wśród widocznych kafelków z filmami, od 0 (bez reklam, Shorts i innych typów)"
    },
    { name: "origin", description: "algorithm (YouTube) lub injected (wstrzyknięte przez wtyczkę)" },
    { name: "pageContext", description: "Typ strony: home, watch, search, other" },
    {
      name: "injectionId",
      description: "Dla origin=injected: powiązany wiersz w injections.csv; puste dla rekomendacji YouTube"
    }
  ],
  events: [
    { name: "eventId", description: "Identyfikator zdarzenia" },
    { name: "sessionId", description: "Sesja" },
    { name: "timestamp", description: "Moment zdarzenia (ms epoch UTC)" },
    { name: "eventType", description: "click, play, pause, seek, watch_end, like, dislike" },
    { name: "contentId", description: "Identyfikator filmu" },
    {
      name: "impressionId",
      description: "Impresja, z której wybrano ten film; puste = film otwarty w inny sposób"
    },
    ...DATA_COLUMNS
  ],
  contents: [
    { name: "contentId", description: "Identyfikator filmu" },
    { name: "title", description: "Tytuł", freeText: true },
    { name: "channelName", description: "Nazwa kanału", freeText: true },
    { name: "category", description: "Kategoria YouTube (po angielsku)" },
    { name: "durationSec", description: "Długość filmu w sekundach" },
    { name: "publishedDate", description: "Data publikacji (ISO 8601)" },
    { name: "fetchedAt", description: "Kiedy pobrano metadane (ms epoch UTC)" }
  ],
  injections: [
    { name: "injectionId", description: "Identyfikator próby wstrzyknięcia (decyzji algorytmu)" },
    { name: "sessionId", description: "Sesja" },
    { name: "timestamp", description: "Moment decyzji (ms epoch UTC)" },
    { name: "pageType", description: "Typ strony, na której wstrzyknięto" },
    { name: "surface", description: "Powierzchnia wstrzyknięcia (obecnie: sidebar)" },
    { name: "strategy", description: "Strategia wyboru treści" },
    { name: "seed", description: "Ziarno generatora użyte w tym wyborze" },
    { name: "poolSize", description: "Liczba pozycji w puli" },
    { name: "candidateCount", description: "Ile pozycji puli spełniało kryterium niezwiązane z profilem" },
    { name: "contentId", description: "Wybrany film; puste, gdy wybór się nie odbył" },
    { name: "category", description: "Kategoria nadana pozycji w puli przez badacza" },
    { name: "targetPosition", description: "Zamierzona pozycja kafelka wśród widocznych, od 0" },
    { name: "status", description: "inserted (wstawiono i sprawdzono) lub failed" },
    { name: "reason", description: "Powód niepowodzenia; puste dla inserted" }
  ]
};

function escapeCell(value: unknown, freeText: boolean): string {
  if (value === null || value === undefined) return "";
  let s =
    typeof value === "object"
      ? JSON.stringify(value)
      : typeof value === "boolean"
        ? value
          ? "true"
          : "false"
        : String(value);
  if (freeText && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** BOM na początku sprawia, że Excel poprawnie odczytuje polskie znaki (UTF-8). */
export function toCsv(rows: object[], columns: Column[]): string {
  const header = columns.map((c) => c.name).join(",");
  const lines = rows.map((row) =>
    columns
      .map((c) => escapeCell((row as Record<string, unknown>)[c.name], Boolean(c.freeText)))
      .join(",")
  );
  return "\uFEFF" + [header, ...lines].join("\r\n") + "\r\n";
}

function flattenEvent(e: TrackedEvent): Record<string, unknown> {
  const row: Record<string, unknown> = { ...e };
  for (const key of ALLOWED_EVENT_DATA_KEYS) row[`data_${key}`] = e.data?.[key];
  return row;
}

function buildSchema(bundle: ExportBundle): object {
  return {
    schemaVersion: bundle.schemaVersion,
    exportedAt: bundle.exportedAt,
    notes: [
      "Znaczniki czasu to milisekundy od 1970-01-01 UTC (epoch ms).",
      "Puste pole w CSV oznacza brak wartości (null).",
      "impressions: kafelek widoczny w co najmniej 50% przez co najmniej 1 s; position to kolejność wśród widocznych kafelków z filmami (bez reklam, Shorts i innych typów), od 0.",
      "events.impressionId łączy zdarzenia z impresją, z której wybrano film; puste, gdy film otwarto w inny sposób.",
      "Kolumny title i channelName zaczynające się od = + - @ mają w CSV dodany apostrof na początku (ochrona przed formułami w arkuszach). W JSON wartości są bez zmian.",
      "Tryb aktywny: injections to decyzje algorytmu (także dla treści, których użytkownik nie zobaczył). Impresje wstrzykniętych treści mają origin=injected i injectionId; ich dalsze zdarzenia łączy impressionId.",
      "Tablica diagnostics (tylko w JSON) to dane techniczne, nie badawcze."
    ],
    tables: Object.fromEntries(
      Object.entries(TABLES).map(([table, columns]) => [
        table,
        columns.map((c) => ({ name: c.name, description: c.description }))
      ])
    )
  };
}

/** Jeden plik CSV na tabelę plus schema.json z opisem kolumn. */
export function buildExportFiles(bundle: ExportBundle): ExportFile[] {
  const tables: Array<[TableName, object[]]> = [
    ["participants", bundle.participants],
    ["sessions", bundle.sessions],
    ["impressions", bundle.impressions],
    ["events", bundle.events.map(flattenEvent)],
    ["contents", bundle.contents],
    ["injections", bundle.injections ?? []]
  ];
  const files: ExportFile[] = tables.map(([name, rows]) => ({
    name: `${name}.csv`,
    content: toCsv(rows, TABLES[name]),
    mime: "text/csv"
  }));
  files.push({
    name: "schema.json",
    content: JSON.stringify(buildSchema(bundle), null, 2),
    mime: "application/json"
  });
  return files;
}
