# Zmiany w `src/background/service-worker.ts`

Popup wysyła dwie wiadomości, których router dziś nie obsługuje w dokładnie tej
formie: `END_PARTICIPANT` (zamiast `RESET_SESSION`). Trzeba zmienić dwie rzeczy.

## 1. Dodać typ wiadomości w `src/shared/types.ts`

W `ExtensionMessage`, obok `RESET_SESSION`, dopisz:

```typescript
  | { type: "END_PARTICIPANT" } // kasuje dane lokalne i uczestnika; wymaga ponownej zgody
```

## 2. Zmiana funkcji `resetSession` i router w service-worker.ts

Zastąp obecną `resetSession` tą (różnica: nie tworzy nowego uczestnika, tylko
go usuwa, żeby popup pokazał ekran powitalny):

```typescript
async function endParticipant(): Promise<void> {
  const { participantId } = await chrome.storage.local.get("participantId");
  if (!participantId) return;
  await notifyTabsToStopTracking();
  eventBuffer = [];
  if (flushTimer) {
    clearInterval(flushTimer);
    flushTimer = null;
  }
  chrome.alarms.clear("session-timeout-check");
  await db.clearAll();
  // Usuwamy wszystko z chrome.storage poza dziennikiem stanu (health),
  // aby popup trafił na ekran powitalny (hasConsent == false).
  await chrome.storage.local.remove([
    "participantId",
    "isRecording",
    "sessionId",
    "lastActivity",
    "eventCount",
    "outboxSeeded"
  ]);
  await health.clearFatal();
  await health.refreshBadge();
}
```

W routerze wiadomości zamień (lub dodaj obok) obsługę:

```typescript
      case "END_PARTICIPANT":
        await endParticipant();
        sendResponse(await getState());
        break;
```

Jeśli nie używasz już nigdzie `RESET_SESSION`, możesz usunąć też starą funkcję
`resetSession` i wpis w routerze. Jeśli chcesz zachować stary API (np. do
automatyzacji), zostaw oba — nic nie przeszkadza.

## 3. Pole `participantId` w `RecordingState`

Popup pokazuje skrócony kod uczestnika w nagłówku. Potrzebuje tego pola w
odpowiedzi na `GET_STATE`. W `src/shared/types.ts`:

```typescript
export interface RecordingState {
  hasConsent: boolean;
  isRecording: boolean;
  sessionId: string | null;
  participantId: string | null;      
  eventCount: number;
  mode: Mode;
}
```

W `service-worker.ts`, w funkcji `getState`:

```typescript
async function getState(): Promise<RecordingState> {
  const stored = await chrome.storage.local.get([
    "participantId",
    "isRecording",
    "sessionId",
    "eventCount",
    "mode"
  ]);
  return {
    hasConsent: Boolean(stored.participantId),
    isRecording: Boolean(stored.isRecording),
    sessionId: stored.sessionId ?? null,
    participantId: stored.participantId ?? null,   
    eventCount: stored.eventCount ?? 0,
    mode: (stored.mode as Mode | undefined) ?? "passive"
  };
}
```
