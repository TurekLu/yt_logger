import { COLLECTIONS } from "./validate.js";

/**
 * Magazyn w MongoDB. Pakiet "mongodb" ładujemy dopiero tutaj, żeby reszta
 * serwera (i testy) działała bez niego.
 *
 * Dokumenty mają _id wyliczone przez serwer, więc ponowne wysłanie tej samej
 * partii nadpisuje te same dokumenty zamiast je dublować.
 */
export async function createMongoStore({ uri, dbName }) {
  const { MongoClient } = await import("mongodb");
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  await client.connect();
  const db = client.db(dbName);

  await Promise.all([
    db.collection("impressions").createIndex({ participantId: 1, timestamp: 1 }),
    db.collection("events").createIndex({ participantId: 1, timestamp: 1 }),
    db.collection("injections").createIndex({ participantId: 1, timestamp: 1 }),
    db.collection("sessions").createIndex({ participantId: 1 }),
    db.collection("contents").createIndex({ participantId: 1 }),
    db.collection("participants").createIndex({ participantId: 1 })
  ]);

  return {
    name: "mongo",
    async upsertMany(collection, docs) {
      if (docs.length === 0) return;
      await db.collection(collection).bulkWrite(
        docs.map((doc) => ({
          replaceOne: { filter: { _id: doc._id }, replacement: doc, upsert: true }
        })),
        { ordered: false }
      );
    },
    async saveHealth(participantId, doc) {
      await db
        .collection("health")
        .replaceOne({ _id: participantId }, { _id: participantId, ...doc }, { upsert: true });
    },
    async findAll(collection, participantId = null) {
      const filter = participantId === null ? {} : { participantId };
      return db.collection(collection).find(filter).toArray();
    },
    async listHealth() {
      return db.collection("health").find({}).toArray();
    },
    async countByParticipant(participantId) {
      const counts = {};
      for (const c of COLLECTIONS) {
        counts[c] = await db.collection(c).countDocuments({ participantId });
      }
      return counts;
    },
    async close() {
      await client.close();
    }
  };
}
