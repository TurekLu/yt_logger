import test from "node:test";
import assert from "node:assert/strict";
import {
  buildPoolItem, formatAgePl, formatViewsPl, fromApiItem, fromYtdlp,
  parseIsoDuration, parseLinksFile, parseVideoId, titleMatchesHint
} from "../pool-lib.mjs";
import { buildPool, fetchFromApi, fetchFromYtdlp } from "../build-pool.mjs";

test("rozpoznaje identyfikator w różnych postaciach linku", () => {
  const id = "dQw4w9WgXcQ";
  for (const input of [
    id,
    `https://www.youtube.com/watch?v=${id}`,
    `https://www.youtube.com/watch?v=${id}&t=42s&list=PLxyz`,
    `youtube.com/watch?v=${id}`,
    `https://m.youtube.com/watch?v=${id}`,
    `https://youtu.be/${id}?si=abc`,
    `https://www.youtube.com/shorts/${id}`,
    `https://www.youtube.com/embed/${id}`
  ]) assert.equal(parseVideoId(input), id, input);
  for (const bad of ["", "abc", "https://example.com/watch?v=dQw4w9WgXcQ", "https://www.youtube.com/playlist?list=PLxyz", "https://www.youtube.com/@kanal"]) {
    assert.equal(parseVideoId(bad), null, bad);
  }
});

test("plik z linkami: komentarze, kategoria, podpowiedź tytułu, duplikaty, błędy", () => {
  const text = [
    "# komentarz",
    "",
    "https://youtu.be/dQw4w9WgXcQ ; Music ; Never Gonna",
    "https://www.youtube.com/watch?v=jNQXAC9IVRw",
    "https://youtu.be/dQw4w9WgXcQ",
    "to nie jest link"
  ].join("\r\n");
  const { entries, problems } = parseLinksFile(text);
  assert.deepEqual(entries.map((e) => [e.id, e.categoryOverride, e.titleHint]), [
    ["dQw4w9WgXcQ", "Music", "Never Gonna"],
    ["jNQXAC9IVRw", null, null]
  ]);
  assert.equal(problems.length, 2);
  assert.match(problems[0].problem, /duplikat \(linia 3\)/);
  assert.match(problems[1].problem, /nie rozpoznano/);
});

test("czas trwania ISO 8601", () => {
  assert.equal(parseIsoDuration("PT4M13S"), 253);
  assert.equal(parseIsoDuration("PT1H2M3S"), 3723);
  assert.equal(parseIsoDuration("PT19S"), 19);
  assert.equal(parseIsoDuration("P1DT1H"), 90000);
  assert.equal(parseIsoDuration("zle"), null);
});

test("wyświetlenia po polsku w stylu YouTube", () => {
  const cases = [[1, "1 wyświetlenie"], [3, "3 wyświetlenia"], [5, "5 wyświetleń"], [12, "12 wyświetleń"], [523, "523 wyświetlenia"],
    [1234, "1,2 tys. wyświetleń"], [12345, "12 tys. wyświetleń"], [660000, "660 tys. wyświetleń"],
    [1700000, "1,7 mln wyświetleń"], [380000000, "380 mln wyświetleń"], [1700000000, "1,7 mld wyświetleń"], [2000000, "2 mln wyświetleń"]];
  for (const [n, expected] of cases) assert.equal(formatViewsPl(n), expected, String(n));
});

test("wiek filmu po polsku", () => {
  const now = new Date("2026-11-03T12:00:00Z");
  const ago = (days) => new Date(now.getTime() - days * 86400000).toISOString();
  const cases = [[0.02, "28 min temu"], [0.25, "6 godz. temu"], [1, "1 dzień temu"], [3, "3 dni temu"], [15, "2 tyg. temu"],
    [280, "9 mies. temu"], [365.25 * 1.5, "1 rok temu"], [365.25 * 2.2, "2 lata temu"], [365.25 * 5.1, "5 lat temu"],
    [365.25 * 12.1, "12 lat temu"], [365.25 * 22.1, "22 lata temu"]];
  for (const [days, expected] of cases) assert.equal(formatAgePl(ago(days), now), expected, String(days));
  assert.equal(formatAgePl("2027-01-01T00:00:00Z", now), null);
});

test("mapowanie odpowiedzi API i yt-dlp na wspólny kształt", () => {
  const api = fromApiItem({
    id: "AAAAAAAAAAA",
    snippet: { title: "T", channelTitle: "K", categoryId: "10", publishedAt: "2020-01-01T00:00:00Z", liveBroadcastContent: "none" },
    contentDetails: { duration: "PT3M" },
    statistics: { viewCount: "1500" }
  });
  assert.deepEqual(api, { id: "AAAAAAAAAAA", title: "T", channelName: "K", category: "Music", categoryId: "10", durationSec: 180, viewCount: 1500, publishedAt: "2020-01-01T00:00:00Z" });
  const dlp = fromYtdlp({ id: "AAAAAAAAAAA", title: "T", channel: "K", categories: ["Gaming"], duration: 61.4, view_count: 7, upload_date: "20200102" });
  assert.equal(dlp.category, "Gaming");
  assert.equal(dlp.durationSec, 61);
  assert.equal(dlp.publishedAt, "2020-01-02");
  assert.match(fromApiItem({ id: "x", snippet: { liveBroadcastContent: "live" } }).error, /na żywo/);
});

test("pozycja puli: pola, nadpisanie kategorii, błędy i ostrzeżenie o tytule", () => {
  const now = new Date("2026-11-03T00:00:00Z");
  const meta = { id: "AAAAAAAAAAA", title: "Despacito", channelName: "K", category: "Music", durationSec: 282, viewCount: 8700000000, publishedAt: "2017-01-12T21:00:02Z" };
  const ok = buildPoolItem(meta, { id: "AAAAAAAAAAA", categoryOverride: null, titleHint: "despacito" }, now);
  assert.deepEqual(ok.item, { contentId: "AAAAAAAAAAA", title: "Despacito", channelName: "K", category: "Music", durationSec: 282, viewsLabel: "8,7 mld wyświetleń", ageLabel: "9 lat temu" });
  assert.deepEqual(ok.warnings, []);
  assert.equal(buildPoolItem(meta, { id: "x", categoryOverride: "Gaming", titleHint: null }, now).item.category, "Gaming");
  assert.match(buildPoolItem(meta, { id: "x", categoryOverride: null, titleHint: "Gangnam" }, now).warnings[0], /nie pasuje/);
  assert.match(buildPoolItem(undefined, { id: "x" }, now).error, /nie zwrócił/);
  assert.match(buildPoolItem({ ...meta, category: null, categoryId: "99" }, { id: "x", categoryOverride: null }, now).error, /nieznana kategoria \(numer 99\)/);
  assert.match(buildPoolItem({ ...meta, durationSec: 0 }, { id: "x" }, now).error, /długości/);
  assert.equal(titleMatchesHint("Me at the zoo", "AT THE zoo"), true);
});

test("API: partie po 50, klucz w adresie, błąd HTTP zgłaszany czytelnie", async () => {
  const ids = Array.from({ length: 120 }, (_, i) => `id${String(i).padStart(9, "0")}`);
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(new URL(url));
    const asked = new URL(url).searchParams.get("id").split(",");
    return { ok: true, json: async () => ({ items: asked.filter((id) => id !== ids[3]).map((id) => ({ id, snippet: { title: "T", channelTitle: "K", categoryId: "27" }, contentDetails: { duration: "PT1M" } })) }) };
  };
  const result = await fetchFromApi(ids, { key: "KLUCZ", fetchImpl });
  assert.equal(calls.length, 3);
  assert.equal(calls[0].searchParams.get("key"), "KLUCZ");
  assert.equal(calls[0].searchParams.get("id").split(",").length, 50);
  assert.equal(result.size, 119);
  assert.equal(result.has(ids[3]), false);
  await assert.rejects(fetchFromApi(["AAAAAAAAAAA"], { key: "z", fetchImpl: async () => ({ ok: false, status: 403, text: async () => "quota" }) }), /403/);
});

test("yt-dlp: film niedostępny nie przerywa reszty", async () => {
  const exec = async (_cmd, args) => {
    const url = args.at(-1);
    if (url.endsWith("BBBBBBBBBBB")) throw new Error("ERROR: Video unavailable");
    return { stdout: JSON.stringify({ id: url.slice(-11), title: "T", channel: "K", categories: ["Music"], duration: 100, view_count: 5, upload_date: "20200101" }) };
  };
  const result = await fetchFromYtdlp(["AAAAAAAAAAA", "BBBBBBBBBBB", "CCCCCCCCCCC"], { exec });
  assert.deepEqual([...result.keys()], ["AAAAAAAAAAA", "CCCCCCCCCCC"]);
});

test("całość: raport łączy poprawne pozycje, ostrzeżenia i błędy w kolejności linii", async () => {
  const text = [
    "AAAAAAAAAAA ; ; Pierwszy",
    "BBBBBBBBBBB ; ; Oczekiwany inny tytuł",
    "CCCCCCCCCCC",
    "zły wpis"
  ].join("\n");
  const metas = new Map([
    ["AAAAAAAAAAA", { id: "AAAAAAAAAAA", title: "Pierwszy film", channelName: "K", category: "Music", durationSec: 60, viewCount: 10, publishedAt: "2020-01-01" }],
    ["BBBBBBBBBBB", { id: "BBBBBBBBBBB", title: "Zupełnie coś innego", channelName: "K", category: "Gaming", durationSec: 60, viewCount: 10, publishedAt: "2020-01-01" }]
  ]);
  const { items, report } = await buildPool(text, async () => metas, new Date("2026-11-03"));
  assert.equal(items.length, 2);
  assert.deepEqual(report.map((r) => [r.line, r.status]), [[1, "ok"], [2, "sprawdź"], [3, "błąd"], [4, "błąd"]]);
});
