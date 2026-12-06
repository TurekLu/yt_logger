
export type ErrorCode =
  | "SYNC_UNREACHABLE"
  | "SYNC_BAD_STUDY_CODE"
  | "SYNC_SERVER_ERROR"
  | "SYNC_REJECTED"
  | "DB_WRITE_FAILED"
  | "SESSION_START_FAILED";

export interface HealthState {
  lastSyncOkAt: number | null;
  lastSyncAttemptAt: number | null;
  consecutiveFailures: number;
  lastErrorCode: ErrorCode | null;
  lastErrorAt: number | null;
  /** Błąd zapisu lokalnego: trwa, dopóki następny zapis się nie uda. */
  fatalCode: ErrorCode | null;
  fatalAt: number | null;
  errorCounts: Partial<Record<ErrorCode, number>>;
  rejectedRecords: number;
}

export type HealthStatus = "ok" | "warn" | "error";

export interface HealthReport {
  syncEnabled: boolean;
  status: HealthStatus;
  pending: number;
  health: HealthState;
}

export const EMPTY_HEALTH: HealthState = {
  lastSyncOkAt: null,
  lastSyncAttemptAt: null,
  consecutiveFailures: 0,
  lastErrorCode: null,
  lastErrorAt: null,
  fatalCode: null,
  fatalAt: null,
  errorCounts: {},
  rejectedRecords: 0
};

/** Po ilu nieudanych próbach z rzędu uznajemy, że to problem wymagający reakcji. */
export const FAILURES_BEFORE_ERROR = 3;
export const PENDING_WARN_THRESHOLD = 2000;

export function computeStatus(health: HealthState, pending: number, syncEnabled: boolean): HealthStatus {
  if (health.fatalCode) return "error";
  if (!syncEnabled) return "ok";
  if (health.consecutiveFailures >= FAILURES_BEFORE_ERROR) return "error";
  if (health.consecutiveFailures > 0 || pending > PENDING_WARN_THRESHOLD) return "warn";
  return "ok";
}


const SYNC_PROBLEM = {
  what: "Nie można połączyć się z serwerem.",
  action: "Dane są bezpieczne w przeglądarce. Kliknij „Wyślij dane teraz”."
};
const LOCAL_PROBLEM = {
  what: "Wtyczka nie może zapisać danych.",
  action: "Zamknij i otwórz przeglądarkę, a potem spróbuj ponownie."
};

export const ERROR_MESSAGES: Record<ErrorCode, { what: string; action: string }> = {
  SYNC_UNREACHABLE: SYNC_PROBLEM,
  SYNC_BAD_STUDY_CODE: SYNC_PROBLEM,
  SYNC_SERVER_ERROR: SYNC_PROBLEM,
  SYNC_REJECTED: SYNC_PROBLEM,
  DB_WRITE_FAILED: LOCAL_PROBLEM,
  SESSION_START_FAILED: LOCAL_PROBLEM
};
