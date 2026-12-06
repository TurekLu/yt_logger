import http from "node:http";
import crypto from "node:crypto";
import { COLLECTIONS, keyOf, sanitizeHealth, validateRecord } from "./validate.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID = /^[\w.-]{1,64}$/;

/** Porównanie kodów odporne na pomiar czasu (przez skróty o stałej długości). */
function sameSecret(given, expected) {
  if (typeof given !== "string" || !expected) return false;
  const a = crypto.createHash("sha256").update(given).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function readJsonBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooLarge = false;
    const chunks = [];
    req.on("data", (chunk) => {
      if (tooLarge) return; // dalsze dane odczytujemy i odrzucamy, żeby móc odpowiedzieć
      size += chunk.length;
      if (size > limit) {
        tooLarge = true;
        chunks.length = 0;
        reject(new HttpError(413, "payload-too-large"));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (tooLarge) return;
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new HttpError(400, "invalid-json"));
      }
    });
    req.on("error", reject);
  });
}

/**
 * @param {object} options
 * @param {object} options.store  magazyn (patrz store-memory.js)
 * @param {string} options.studyCode  kod badania wbudowany w paczkę wtyczki
 * @param {string} options.adminCode  kod badacza do eksportu i podglądu stanu
 */
export function createServer({
  store,
  studyCode,
  adminCode,
  maxBodyBytes = 1_000_000,
  maxRecordsPerBatch = 1000,
  log = () => {}
}) {
  const requireStudy = (req) => {
    if (!sameSecret(req.headers["x-study-code"], studyCode)) throw new HttpError(401, "bad-study-code");
  };
  const requireAdmin = (req) => {
    if (!sameSecret(req.headers["x-admin-code"], adminCode)) throw new HttpError(401, "bad-admin-code");
  };

  async function handleBatch(req) {
    requireStudy(req);
    const body = await readJsonBody(req, maxBodyBytes);
    if (typeof body?.participantId !== "string" || !UUID.test(body.participantId)) {
      throw new HttpError(400, "bad-participant-id");
    }
    if (typeof body.batchId !== "string" || !ID.test(body.batchId)) {
      throw new HttpError(400, "bad-batch-id");
    }
    const records = body.records;
    if (records === null || typeof records !== "object") throw new HttpError(400, "no-records");

    let total = 0;
    for (const c of COLLECTIONS) if (Array.isArray(records[c])) total += records[c].length;
    if (total > maxRecordsPerBatch) throw new HttpError(413, "too-many-records");

    const pid = body.participantId;
    const accepted = {};
    const rejected = [];

    for (const collection of COLLECTIONS) {
      const list = Array.isArray(records[collection]) ? records[collection] : [];
      const docs = [];
      for (const raw of list) {
        const result = validateRecord(collection, raw);
        if (!result.ok) {
          rejected.push({ collection, id: String(raw?.[keyOf(collection)] ?? "").slice(0, 64), reason: result.reason });
          continue;
        }
        // Rekordy uczestnika i sesji muszą należeć do uczestnika z nagłówka partii.
        if ((collection === "participants" || collection === "sessions") && result.doc.participantId !== pid) {
          rejected.push({ collection, id: result.id, reason: "participant-mismatch" });
          continue;
        }
        const _id = collection === "contents" ? `${pid}:${result.id}` : result.id;
        docs.push({ ...result.doc, participantId: pid, _id });
      }
      await store.upsertMany(collection, docs);
      accepted[collection] = docs.length;
    }

    await store.saveHealth(pid, {
      ...sanitizeHealth(body.health),
      schemaVersion: typeof body.schemaVersion === "string" ? body.schemaVersion.slice(0, 20) : undefined,
      receivedAt: Date.now(),
      lastBatchId: body.batchId
    });

    log(`batch ${body.batchId} od ${pid.slice(0, 8)}: ${JSON.stringify(accepted)}, odrzucone: ${rejected.length}`);
    return { ok: true, batchId: body.batchId, accepted, rejected: rejected.slice(0, 50) };
  }

  /** Eksport w kształcie pliku JSON z wtyczki (ExportBundle), gotowy do tej samej analizy. */
  async function handleExport(req, url) {
    requireAdmin(req);
    const pid = url.searchParams.get("participantId");
    if (pid !== null && !UUID.test(pid)) throw new HttpError(400, "bad-participant-id");
    const bundle = { exportedAt: Date.now() };
    const health = await store.listHealth();
    bundle.schemaVersion = health.find((h) => h.schemaVersion)?.schemaVersion ?? "unknown";
    for (const c of COLLECTIONS) {
      const rows = await store.findAll(c, pid);
      bundle[c] = rows
        .map(({ _id, ...rest }) => {
          // participantId jest częścią schematu tylko w participants i sessions.
          if (c !== "participants" && c !== "sessions") delete rest.participantId;
          return rest;
        })
        .sort((a, b) => (a.timestamp ?? a.consentTimestamp ?? a.startTime ?? a.fetchedAt ?? 0) -
          (b.timestamp ?? b.consentTimestamp ?? b.startTime ?? b.fetchedAt ?? 0));
    }
    bundle.diagnostics = [];
    return bundle;
  }

  /** Podgląd dla badacza: kto wysyła dane i czy wtyczki zgłaszają problemy. */
  async function handleStatus(req) {
    requireAdmin(req);
    const health = await store.listHealth();
    const participants = [];
    for (const h of health) {
      const { _id, ...rest } = h;
      participants.push({ participantId: _id, counts: await store.countByParticipant(_id), ...rest });
    }
    participants.sort((a, b) => (b.receivedAt ?? 0) - (a.receivedAt ?? 0));
    return { ok: true, now: Date.now(), participants };
  }

  return http.createServer(async (req, res) => {
    const send = (status, payload) => {
      const text = JSON.stringify(payload);
      res.writeHead(status, {
        "content-type": "application/json; charset=utf-8",
        "content-length": Buffer.byteLength(text),
        "cache-control": "no-store",
        // Po odrzuceniu zbyt dużego żądania zamykamy połączenie: nie czekamy na resztę danych.
        ...(status === 413 ? { connection: "close" } : {})
      });
      res.end(text);
    };
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      const path = url.pathname;
      if (req.method === "GET" && path === "/v1/health") return send(200, { ok: true });
      if (req.method === "POST" && path === "/v1/batches") return send(200, await handleBatch(req));
      if (req.method === "GET" && path === "/v1/export") return send(200, await handleExport(req, url));
      if (req.method === "GET" && path === "/v1/status") return send(200, await handleStatus(req));
      send(404, { ok: false, error: "not-found" });
    } catch (err) {
      if (err instanceof HttpError) return send(err.status, { ok: false, error: err.message });
      log(`błąd: ${err?.stack ?? err}`);
      send(500, { ok: false, error: "server-error" });
    }
  });
}
