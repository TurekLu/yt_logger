import { createMongoStore } from "./store-mongo.js";

/**
 * Usuwa CAŁĄ bazę badania. Uruchamiaj po zakończeniu badania i po zapisaniu eksportu:
 *   npm run wipe -- --yes
 * Bez --yes tylko pokazuje, co by usunął.
 */
const env = process.env;
const uri = env.MONGODB_URI ?? "mongodb://127.0.0.1:27017";
const dbName = env.DB_NAME ?? "rcl_research";

if (!process.argv.includes("--yes")) {
  console.log(`Usunięto by całą bazę "${dbName}". Aby to zrobić, uruchom: npm run wipe -- --yes`);
  process.exit(0);
}

const store = await createMongoStore({ uri, dbName });
await store.wipeAll();
await store.close();
console.log(`Baza "${dbName}" została w całości usunięta.`);
