
export const SYNC_CONFIG = {
  enabled: true,
  endpoint: "http://localhost:8787",
  studyCode: "dyplom-badanie-prototypu-2026",
  intervalMinutes: 1, // jak często budzik uruchamia wysyłkę
  batchSize: 300, // maks. rekordów w jednej partii
  maxBatchesPerRun: 5, // maks. partii w jednym uruchomieniu
  timeoutMs: 8000 // czas oczekiwania na odpowiedź serwera
};

export type SyncConfig = typeof SYNC_CONFIG;
