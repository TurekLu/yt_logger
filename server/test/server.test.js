import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "../src/app.js";
import { createMemoryStore } from "../src/store-memory.js";
import { EVENT_DATA_KEYS } from "../src/validate.js";

const PID = "43ebace0-87a0-4db8-85ad-d2c253058c9d";
const OTHER_PID = "d631b6e5-956d-4574-b646-044401c3abac";
const STUDY = "kod-badania";
const ADMIN = "kod-admina";

async function start() {
  const store = createMemoryStore();
  const server = createServer({ store, studyCode: STUDY, adminCode: ADMIN, maxBodyBytes: 20_000, maxRecordsPerBatch: 50 });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (method, path, { body, study = STUDY, admin } = {}) =>
    fetch(base + path, {
      method,
      headers: {
        "content-type": "application/json",
        ...(study ? { "x-study-code": study } : {}),
        ...(admin ? { "x-admin-code": admin } : {})
      },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body)
    }).then(async (r) => ({ status: r.status, json: await r.json() }));
  return { store, call, close: () => new Promise((r) => { server.close(r); server.closeAllConnections(); }) };
}

const participant = { participantId: PID, consentTimestamp: 1, consentVersion: "1.0", extensionVersion: "0.1.0" };
const session = { sessionId: "s1", participantId: PID, mode: "active", startTime: 10, endTime: null, deviceType: "desktop" };
const impression = {
  impressionId: "i1", sessionId: "s1", timestamp: 20, contentId: "AAAAAAAAAAA", contentKind: "video",
  surface: "sidebar", position: 1, origin: "algorithm", pageContext: "watch", injectionId: null
};
const event = {
  eventId: "e1", sessionId: "s1", timestamp: 30, eventType: "click", contentId: "AAAAAAAAAAA", impressionId: "i1",
  data: { surface: "sidebar", position: 1, hadImpression: true, targetVideoId: "VIDEOABCDEF" }
};
const content = {
  contentId: "AAAAAAAAAAA", title: "Tytuł", channelName: "Kanał", category: "Music",
  durationSec: 100, publishedDate: "2020-01-01", fetchedAt: 40
};
const batch = (records, extra = {}) => ({
  batchId: "b1", participantId: PID, schemaVersion: "1.2", records, health: { consecutiveFailures: 0 }, ...extra
});

test("przyjmuje partię, a ponowne wysłanie nie dubluje rekordów", async () => {
  const s = await start();
  const records = { participants: [participant], sessions: [session], impressions: [impression], events: [event], contents: [content] };
  const first = await s.call("POST", "/v1/batches", { body: batch(records) });
  assert.equal(first.status, 200);
  assert.equal(first.json.accepted.events, 1);
  await s.call("POST", "/v1/batches", { body: batch(records, { batchId: "b2" }) });
  const exp = await s.call("GET", "/v1/export", { admin: ADMIN });
  assert.equal(exp.json.events.length, 1);
  assert.equal(exp.json.impressions.length, 1);
  assert.equal(exp.json.contents.length, 1);
  assert.equal(exp.json.schemaVersion, "1.2");
  await s.close();
});

test("zmieniony rekord (np. zamknięta sesja) nadpisuje poprzednią wersję", async () => {
  const s = await start();
  await s.call("POST", "/v1/batches", { body: batch({ sessions: [session] }) });
  await s.call("POST", "/v1/batches", { body: batch({ sessions: [{ ...session, endTime: 99 }] }, { batchId: "b2" }) });
  const exp = await s.call("GET", "/v1/export", { admin: ADMIN });
  assert.equal(exp.json.sessions.length, 1);
  assert.equal(exp.json.sessions[0].endTime, 99);
  await s.close();
});

test("eksport ma kształt pliku z wtyczki (bez pól serwera)", async () => {
  const s = await start();
  await s.call("POST", "/v1/batches", { body: batch({ participants: [participant], impressions: [impression], events: [event] }) });
  const exp = (await s.call("GET", "/v1/export", { admin: ADMIN })).json;
  assert.deepEqual(exp.impressions[0], impression);
  assert.deepEqual(exp.events[0], event);
  assert.deepEqual(exp.participants[0], participant);
  assert.equal("_id" in exp.events[0], false);
  await s.close();
});

test("odrzuca złe kody i niepoprawne żądania", async () => {
  const s = await start();
  assert.equal((await s.call("POST", "/v1/batches", { body: batch({}), study: "zly" })).status, 401);
  assert.equal((await s.call("POST", "/v1/batches", { body: batch({}), study: null })).status, 401);
  assert.equal((await s.call("GET", "/v1/export", { admin: "zly" })).status, 401);
  assert.equal((await s.call("GET", "/v1/export")).status, 401);
  assert.equal((await s.call("POST", "/v1/batches", { body: batch({}, { participantId: "nie-uuid" }) })).status, 400);
  assert.equal((await s.call("POST", "/v1/batches", { body: "{nie json" })).status, 400);
  assert.equal((await s.call("POST", "/v1/batches", { body: { ...batch({}), records: null } })).status, 400);
  assert.equal((await s.call("GET", "/v1/nie-ma")).status, 404);
  await s.close();
});

test("odrzuca za duże partie", async () => {
  const s = await start();
  const many = Array.from({ length: 51 }, (_, i) => ({ ...event, eventId: `e${i}` }));
  assert.equal((await s.call("POST", "/v1/batches", { body: batch({ events: many }) })).status, 413);
  const huge = { ...batch({}), padding: "x".repeat(30_000) };
  assert.equal((await s.call("POST", "/v1/batches", { body: huge })).status, 413);
  await s.close();
});

test("zapisuje tylko znane pola, nadmiarowe odrzuca", async () => {
  const s = await start();
  const dirty = {
    ...event,
    email: "ktos@example.com",
    data: { ...event.data, searchQuery: "tajne", nested: { a: 1 } }
  };
  const res = await s.call("POST", "/v1/batches", { body: batch({ events: [dirty] }) });
  assert.equal(res.json.accepted.events, 1);
  const stored = (await s.call("GET", "/v1/export", { admin: ADMIN })).json.events[0];
  assert.equal("email" in stored, false);
  assert.equal("searchQuery" in stored.data, false);
  assert.equal("nested" in stored.data, false);
  assert.equal(stored.data.targetVideoId, "VIDEOABCDEF");
  await s.close();
});

test("odrzuca niepoprawne rekordy, resztę partii przyjmuje", async () => {
  const s = await start();
  const bad = { ...event, eventId: "e2", eventType: "dziwny" };
  const noId = { ...event, eventId: undefined };
  const res = await s.call("POST", "/v1/batches", { body: batch({ events: [event, bad, noId, 5] }) });
  assert.equal(res.json.accepted.events, 1);
  assert.equal(res.json.rejected.length, 3);
  assert.match(res.json.rejected[0].reason, /bad-field:eventType/);
  await s.close();
});

test("rekord sesji innego uczestnika jest odrzucany", async () => {
  const s = await start();
  const foreign = { ...session, participantId: OTHER_PID };
  const res = await s.call("POST", "/v1/batches", { body: batch({ sessions: [foreign] }) });
  assert.equal(res.json.accepted.sessions, 0);
  assert.equal(res.json.rejected[0].reason, "participant-mismatch");
  await s.close();
});

test("metadane tego samego filmu od różnych uczestników nie nadpisują się", async () => {
  const s = await start();
  await s.call("POST", "/v1/batches", { body: batch({ contents: [content] }) });
  await s.call("POST", "/v1/batches", { body: batch({ contents: [{ ...content, title: "Inny" }] }, { participantId: OTHER_PID, batchId: "b2" }) });
  const exp = (await s.call("GET", "/v1/export", { admin: ADMIN })).json;
  assert.equal(exp.contents.length, 2);
  await s.close();
});

test("serwer nie udostępnia usuwania danych", async () => {
  const s = await start();
  await s.call("POST", "/v1/batches", { body: batch({ events: [event] }) });
  assert.equal((await s.call("DELETE", `/v1/participants/${PID}`)).status, 404);
  assert.equal((await s.call("GET", "/v1/export", { admin: ADMIN })).json.events.length, 1);
  await s.close();
});

test("status pokazuje uczestników i raporty stanu z wtyczki", async () => {
  const s = await start();
  const health = { consecutiveFailures: 4, lastErrorCode: "SYNC_UNREACHABLE", pending: 120, errorCounts: { SYNC_UNREACHABLE: 4, "zly kod": 1 }, haslo: "x" };
  await s.call("POST", "/v1/batches", { body: batch({ events: [event] }, { health }) });
  const st = (await s.call("GET", "/v1/status", { admin: ADMIN })).json;
  assert.equal(st.participants.length, 1);
  const p = st.participants[0];
  assert.equal(p.participantId, PID);
  assert.equal(p.counts.events, 1);
  assert.equal(p.lastErrorCode, "SYNC_UNREACHABLE");
  assert.equal(p.pending, 120);
  assert.deepEqual(p.errorCounts, { SYNC_UNREACHABLE: 4 });
  assert.equal("haslo" in p, false);
  assert.equal((await s.call("GET", "/v1/status")).status, 401);
  await s.close();
});

test("lista pól zdarzeń na serwerze zgadza się z listą we wtyczce", () => {
  const source = readFileSync(new URL("../../src/shared/utils.ts", import.meta.url), "utf8");
  const block = /ALLOWED_EVENT_DATA_KEYS = new Set\(\[([\s\S]*?)\]\)/.exec(source)?.[1] ?? "";
  const keys = [...block.matchAll(/"(\w+)"/g)].map((m) => m[1]).sort();
  assert.deepEqual(keys, [...EVENT_DATA_KEYS].sort());
});
