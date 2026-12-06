import type {
  Participant,
  Session,
  Impression,
  TrackedEvent,
  ContentMeta,
  DiagnosticRecord,
  InjectionRecord
} from "../shared/types";
import { SYNC_CONFIG } from "../shared/config";

const DB_NAME = "rcl_research_db";
const DB_VERSION = 4; // v2: diagnostics, v3: injections, v4: outbox (kolejka wysyłki)

/** Kolekcje wysyłane do serwera i pole z identyfikatorem rekordu w każdej z nich. */
export const SYNCED_STORES = {
  participants: "participantId",
  sessions: "sessionId",
  impressions: "impressionId",
  events: "eventId",
  contents: "contentId",
  injections: "injectionId"
} as const;

export type SyncedStore = keyof typeof SYNCED_STORES;

/** Wpis w kolejce wysyłki. queuedAt pozwala nie usunąć wpisu, jeśli rekord zmieniono w trakcie wysyłki. */
export interface OutboxEntry {
  key: string;
  store: SyncedStore;
  id: string;
  queuedAt: number;
}

export type SyncRecords = Record<SyncedStore, unknown[]>;

function isSynced(storeName: string): storeName is SyncedStore {
  return storeName in SYNCED_STORES;
}

/**
 * "Tabele" (object stores) odpowiadające modelowi danych oraz kolejka wysyłki.
 * Każda tabela z danymi ma indeks po sessionId, żeby łatwo wyciągnąć całą sesję do eksportu.
 */
function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = () => {
      const db = req.result;

      if (!db.objectStoreNames.contains("participants")) {
        db.createObjectStore("participants", { keyPath: "participantId" });
      }
      if (!db.objectStoreNames.contains("sessions")) {
        const s = db.createObjectStore("sessions", { keyPath: "sessionId" });
        s.createIndex("participantId", "participantId");
      }
      if (!db.objectStoreNames.contains("impressions")) {
        const i = db.createObjectStore("impressions", {
          keyPath: "impressionId"
        });
        i.createIndex("sessionId", "sessionId");
      }
      if (!db.objectStoreNames.contains("events")) {
        const e = db.createObjectStore("events", { keyPath: "eventId" });
        e.createIndex("sessionId", "sessionId");
      }
      if (!db.objectStoreNames.contains("contents")) {
        db.createObjectStore("contents", { keyPath: "contentId" });
      }
      if (!db.objectStoreNames.contains("diagnostics")) {
        const d = db.createObjectStore("diagnostics", { keyPath: "diagnosticId" });
        d.createIndex("sessionId", "sessionId");
      }
      if (!db.objectStoreNames.contains("injections")) {
        const inj = db.createObjectStore("injections", { keyPath: "injectionId" });
        inj.createIndex("sessionId", "sessionId");
      }
      if (!db.objectStoreNames.contains("outbox")) {
        db.createObjectStore("outbox", { keyPath: "key" });
      }
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function outboxEntry(store: SyncedStore, record: object): OutboxEntry {
  const id = String((record as Record<string, unknown>)[SYNCED_STORES[store]]);
  return { key: `${store}|${id}`, store, id, queuedAt: Date.now() };
}

/**
 * Zapis rekordu. Gdy wysyłka jest włączona, wpis do kolejki powstaje w TEJ SAMEJ
 * transakcji co rekord, więc nie da się zapisać danych bez zakolejkowania ich do wysyłki.
 */
async function put<T extends object>(storeName: string, value: T): Promise<void> {
  const db = await openDb();
  const queue = SYNC_CONFIG.enabled && isSynced(storeName);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(queue ? [storeName, "outbox"] : storeName, "readwrite");
    tx.objectStore(storeName).put(value);
    if (queue) tx.objectStore("outbox").put(outboxEntry(storeName as SyncedStore, value));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

async function getAll<T>(storeName: string): Promise<T[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly");
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve(req.result as T[]);
    req.onerror = () => reject(req.error);
  });
}

// --- API publiczne magazynu ---

export const db = {
  /** Usuwa wszystkie lokalne dane badawcze i kolejkę wysyłki (zgoda i ustawienia zostają w chrome.storage). */
  clearAll: async (): Promise<void> => {
    const dbConn = await openDb();
    const names = Array.from(dbConn.objectStoreNames);
    await new Promise<void>((resolve, reject) => {
      const tx = dbConn.transaction(names, "readwrite");
      names.forEach((n) => tx.objectStore(n).clear());
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },
  saveParticipant: (p: Participant) => put("participants", p),
  saveSession: (s: Session) => put("sessions", s),
  saveImpression: (i: Impression) => put("impressions", i),
  saveEvent: (e: TrackedEvent) => put("events", e),
  saveContentMeta: (c: ContentMeta) => put("contents", c),
  saveDiagnostic: (d: DiagnosticRecord) => put("diagnostics", d),
  saveInjection: (i: InjectionRecord) => put("injections", i),
  getAllContents: () => getAll<ContentMeta>("contents"),

  saveEventsBatch: async (events: TrackedEvent[]): Promise<void> => {
    const dbConn = await openDb();
    const queue = SYNC_CONFIG.enabled;
    return new Promise((resolve, reject) => {
      const tx = dbConn.transaction(queue ? ["events", "outbox"] : "events", "readwrite");
      const store = tx.objectStore("events");
      events.forEach((e) => {
        store.put(e);
        if (queue) tx.objectStore("outbox").put(outboxEntry("events", e));
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  },

  getAllForExport: async () => {
    const [participants, sessions, impressions, events, contents, injections, diagnostics] =
      await Promise.all([
        getAll<Participant>("participants"),
        getAll<Session>("sessions"),
        getAll<Impression>("impressions"),
        getAll<TrackedEvent>("events"),
        getAll<ContentMeta>("contents"),
        getAll<InjectionRecord>("injections"),
        getAll<DiagnosticRecord>("diagnostics")
      ]);
    // IndexedDB zwraca rekordy w kolejności klucza (losowe UUID), nie czasu —
    // do analizy zachowań kolejność chronologiczna jest kluczowa.
    events.sort((a, b) => a.timestamp - b.timestamp);
    impressions.sort((a, b) => a.timestamp - b.timestamp);
    injections.sort((a, b) => a.timestamp - b.timestamp);
    diagnostics.sort((a, b) => a.timestamp - b.timestamp);
    return { participants, sessions, impressions, events, contents, injections, diagnostics };
  },

  // --- Kolejka wysyłki (outbox) ---

  /** Najstarsze wpisy kolejki, maksymalnie `limit`. */
  getOutboxBatch: async (limit: number): Promise<OutboxEntry[]> => {
    const dbConn = await openDb();
    return new Promise((resolve, reject) => {
      const req = dbConn.transaction("outbox", "readonly").objectStore("outbox").getAll(undefined, limit);
      req.onsuccess = () => resolve(req.result as OutboxEntry[]);
      req.onerror = () => reject(req.error);
    });
  },

  outboxCount: async (): Promise<number> => {
    const dbConn = await openDb();
    return new Promise((resolve, reject) => {
      const req = dbConn.transaction("outbox", "readonly").objectStore("outbox").count();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  },

  /** Wczytuje rekordy wskazane przez wpisy kolejki. Rekordy usunięte w międzyczasie są pomijane. */
  loadRecords: async (entries: OutboxEntry[]): Promise<SyncRecords> => {
    const dbConn = await openDb();
    const records: SyncRecords = {
      participants: [],
      sessions: [],
      impressions: [],
      events: [],
      contents: [],
      injections: []
    };
    const stores = [...new Set(entries.map((e) => e.store))];
    if (stores.length === 0) return records;
    await new Promise<void>((resolve, reject) => {
      const tx = dbConn.transaction(stores, "readonly");
      for (const entry of entries) {
        const req = tx.objectStore(entry.store).get(entry.id);
        req.onsuccess = () => {
          if (req.result !== undefined) records[entry.store].push(req.result);
        };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return records;
  },

  /**
   * Usuwa z kolejki wpisy potwierdzone przez serwer. Wpis, który w międzyczasie
   * zakolejkowano ponownie (rekord zmieniono po odczycie), zostaje do następnej wysyłki.
   */
  ackOutbox: async (entries: OutboxEntry[]): Promise<void> => {
    const dbConn = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = dbConn.transaction("outbox", "readwrite");
      const store = tx.objectStore("outbox");
      for (const entry of entries) {
        const req = store.get(entry.key);
        req.onsuccess = () => {
          const current = req.result as OutboxEntry | undefined;
          if (current && current.queuedAt === entry.queuedAt) store.delete(entry.key);
        };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },

  /** Jednorazowo dopisuje do kolejki dane zebrane przed włączeniem wysyłki. */
  seedOutbox: async (): Promise<number> => {
    const dbConn = await openDb();
    const stores = Object.keys(SYNCED_STORES) as SyncedStore[];
    return new Promise((resolve, reject) => {
      let added = 0;
      const tx = dbConn.transaction([...stores, "outbox"], "readwrite");
      const outbox = tx.objectStore("outbox");
      for (const name of stores) {
        const req = tx.objectStore(name).openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) return;
          outbox.put(outboxEntry(name, cursor.value));
          added++;
          cursor.continue();
        };
      }
      tx.oncomplete = () => resolve(added);
      tx.onerror = () => reject(tx.error);
    });
  }
};
