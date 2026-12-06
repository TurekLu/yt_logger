import { createServer } from "./app.js";
import { createMemoryStore } from "./store-memory.js";
import { createMongoStore } from "./store-mongo.js";

const env = process.env;
const useMemory = process.argv.includes("--memory") || env.STORE === "memory";
const studyCode = env.STUDY_CODE ?? "dev-study-code";
const adminCode = env.ADMIN_CODE ?? "dev-admin-code";
const port = Number(env.PORT ?? 8787);
// Nasłuch tylko na tym komputerze: inne urządzenia w sieci nie mają dostępu.
const host = env.HOST ?? "127.0.0.1";

if (!env.STUDY_CODE || !env.ADMIN_CODE) {
  console.warn("UWAGA: używam domyślnych kodów (dev-study-code, dev-admin-code). Ustaw STUDY_CODE i ADMIN_CODE przed badaniem.");
}

const store = useMemory
  ? createMemoryStore()
  : await createMongoStore({
      uri: env.MONGODB_URI ?? "mongodb://127.0.0.1:27017",
      dbName: env.DB_NAME ?? "rcl_research"
    });

const server = createServer({
  store,
  studyCode,
  adminCode,
  log: (line) => console.log(new Date().toISOString(), line)
});

server.listen(port, host, () => {
  console.log(`Serwer działa: http://${host}:${port} (magazyn: ${store.name})`);
  if (store.name === "memory") console.log("Tryb pamięciowy: dane znikną po zamknięciu serwera.");
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, async () => {
    server.close();
    await store.close();
    process.exit(0);
  });
}
