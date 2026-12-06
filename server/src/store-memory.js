import { COLLECTIONS } from "./validate.js";

/** Magazyn w pamięci: do testów i szybkiego uruchomienia bez bazy. Dane znikają po zamknięciu. */
export function createMemoryStore() {
  const data = new Map(COLLECTIONS.map((c) => [c, new Map()]));
  const health = new Map();

  return {
    name: "memory",
    async upsertMany(collection, docs) {
      const target = data.get(collection);
      for (const doc of docs) target.set(doc._id, structuredClone(doc));
    },
    async saveHealth(participantId, doc) {
      health.set(participantId, structuredClone({ _id: participantId, ...doc }));
    },
    async findAll(collection, participantId = null) {
      return [...data.get(collection).values()]
        .filter((d) => participantId === null || d.participantId === participantId)
        .map((d) => structuredClone(d));
    },
    async listHealth() {
      return [...health.values()].map((h) => structuredClone(h));
    },
    async countByParticipant(participantId) {
      const counts = {};
      for (const c of COLLECTIONS) {
        counts[c] = [...data.get(c).values()].filter((d) => d.participantId === participantId).length;
      }
      return counts;
    },
    async close() {}
  };
}
