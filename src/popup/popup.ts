import type { ExportBundle, ExtensionMessage, Mode, RecordingState } from "../shared/types";
import { ERROR_MESSAGES, type HealthReport } from "../shared/health";

const app = document.getElementById("app")!;


const POPUP_CSS = `
:root {
  --czerwien: #a32d2d; --czerwien-ciemna: #8a2525; --czerwien-tlo: #fbeded; --czerwien-obwodka: #e2b9b9;
  --tekst: #2b2b2a; --tekst-slaby: #6b6b66; --linia: #e2e0db; --tlo-2: #f8f7f5;
  --zielony: #2e7d32; --pomaranczowy: #ef6c00;
}
* { box-sizing: border-box; }
body {
  width: 340px; margin: 0; padding: 16px;
  font-family: system-ui, "Segoe UI", sans-serif; font-size: 14px; line-height: 1.45;
  color: var(--tekst); background: #fff;
}
p { margin: 0 0 12px; }
.opis { font-size: 12.5px; color: var(--tekst-slaby); }
.pasek { display: flex; align-items: center; gap: 8px; padding-bottom: 10px; margin-bottom: 12px; border-bottom: 1px solid var(--linia); }
.pasek .tytul { font-size: 15px; font-weight: 600; }
.kropka { width: 9px; height: 9px; border-radius: 50%; background: #b9b7b1; flex: none; }
.kropka.nagrywa { background: var(--czerwien); animation: puls 1.6s ease-in-out infinite; }
.kropka.ok { background: var(--zielony); }
.kropka.warn { background: var(--pomaranczowy); }
.kropka.error { background: var(--czerwien); }
@keyframes puls { 50% { opacity: 0.35; } }
.stan { display: flex; align-items: center; gap: 8px; margin-bottom: 12px; font-size: 13px; }
.stan .licznik { margin-left: auto; color: var(--tekst-slaby); font-size: 12px; }
label.pole { display: block; font-size: 12.5px; color: var(--tekst-slaby); margin-bottom: 12px; }
select { width: 100%; margin-top: 4px; padding: 7px 8px; font: inherit; color: var(--tekst); background: #fff; border: 1px solid var(--linia); border-radius: 6px; }
select:disabled { background: var(--tlo-2); color: var(--tekst-slaby); }
.podpowiedz { display: block; margin-top: 4px; font-size: 11.5px; color: var(--tekst-slaby); }
.zdrowie { font-size: 12.5px; display: flex; gap: 8px; align-items: flex-start; padding: 9px 10px; margin-bottom: 14px; border: 1px solid var(--linia); border-radius: 6px; background: var(--tlo-2); overflow-wrap: anywhere; }
.zdrowie.zdrowie-warn { border-color: #f0cfa6; background: #fff8ef; }
.zdrowie.zdrowie-error { border-color: var(--czerwien-obwodka); background: var(--czerwien-tlo); }
.zdrowie .tresc strong { display: block; font-weight: 600; }
.zdrowie .tresc .dopisek { color: var(--tekst-slaby); }
.przyciski { display: flex; flex-direction: column; gap: 8px; }
.rozdzielacz { height: 1px; background: var(--linia); margin: 4px 0; }
.btn { width: 100%; padding: 9px 10px; font: inherit; font-weight: 500; border-radius: 6px; border: 1px solid var(--linia); background: #fff; color: var(--tekst); cursor: pointer; }
.btn:hover { background: var(--tlo-2); }
.btn:disabled { opacity: 0.55; cursor: default; }
.btn-glowny { background: var(--czerwien); border-color: var(--czerwien); color: #fff; }
.btn-glowny:hover { background: var(--czerwien-ciemna); border-color: var(--czerwien-ciemna); }
.btn-obrys { border-color: var(--czerwien-obwodka); color: var(--czerwien); }
.btn-obrys:hover { background: var(--czerwien-tlo); }
.pytanie { border: 1px solid var(--czerwien-obwodka); border-radius: 6px; background: var(--czerwien-tlo); padding: 10px; }
.pytanie h2 { font-size: 13.5px; font-weight: 600; margin: 0 0 4px; }
.pytanie p { font-size: 12.5px; margin: 0 0 10px; }
.pytanie .przyciski { gap: 6px; }
[hidden] { display: none !important; }
`;

/** Wstrzykuje style raz, przy pierwszym rysowaniu. */
function wstrzyknijStyle(): void {
  if (document.getElementById("rcl-style")) return;
  const el = document.createElement("style");
  el.id = "rcl-style";
  el.textContent = POPUP_CSS;
  document.head.appendChild(el);
}

/**
 * Całe sterowanie na jednym ekranie. Rozróżniamy trzy działania, które łatwo
 * pomylić:
 *   - zatrzymanie nagrywania — przerwa w obrębie jednego uczestnika (np. by
 *     zmienić tryb z pasywnego na aktywny); dane zostają,
 *   - zakończenie badania uczestnika — koniec pracy z tą osobą; czyści dane
 *     lokalne, nie nadając nowego kodu,
 *   - nowy uczestnik — czyści dane i nadaje nowy kod (wymóg „czystej pamięci").
 *
 * Czyszczenie danych jest więc skutkiem zakończenia badania albo przejścia do
 * nowego uczestnika — osobny przycisk usuwania nie jest potrzebny. Zgody nie
 * zbiera okno; jest zbierana osobno, na papierze.
 */

function sendMessage<T = unknown>(message: ExtensionMessage): Promise<T> {
  return chrome.runtime.sendMessage(message);
}

/** Nazwa pliku eksportu niesie początek kodu uczestnika; kod nie jest pokazywany w oknie. */
function nazwaPliku(bundle: ExportBundle): string {
  const kod = (bundle.participants[0]?.participantId ?? "brak-kodu").slice(0, 8);
  const data = new Date().toISOString().slice(0, 10);
  return `rcl_${kod}_${data}`;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function formatCzas(ms: number | null): string {
  return ms === null ? "jeszcze nie było" : new Date(ms).toLocaleString("pl-PL");
}

function tresc(report: HealthReport): string {
  const { health, status, pending } = report;
  const kod = health.fatalCode ?? (status === "ok" ? null : health.lastErrorCode);
  const komunikat = kod ? ERROR_MESSAGES[kod] : null;
  const naglowek = komunikat ? escapeHtml(komunikat.what) : "Działa poprawnie";
  const dzialanie = komunikat ? `${escapeHtml(komunikat.action)}<br>` : "";
  const wysylka = report.syncEnabled
    ? `Ostatnia wysyłka: ${escapeHtml(formatCzas(health.lastSyncOkAt))}. Czeka: ${pending}.`
    : "Wysyłka do serwera jest wyłączona — dane zapisują się tylko w przeglądarce.";
  return `<strong>${naglowek}</strong><span class="dopisek">${dzialanie}${wysylka}</span>`;
}

async function odswiezZdrowie(): Promise<void> {
  const box = document.getElementById("zdrowie");
  if (!box) return;
  const report = await sendMessage<HealthReport>({ type: "GET_HEALTH" });
  box.className = `zdrowie zdrowie-${report.status}`;
  box.innerHTML = `<span class="kropka ${report.status}"></span><span class="tresc">${tresc(report)}</span>`;
  const wyslij = document.getElementById("wyslijBtn");
  if (wyslij) wyslij.hidden = !report.syncEnabled;
}

interface Akcja {
  etykieta: string;
  klasa?: string;
  dzialanie: () => void | Promise<void>;
}

function pokazPytanie(tytul: string, opis: string, akcje: Akcja[]): void {
  const panel = document.getElementById("pytanie");
  const przyciski = document.getElementById("przyciski");
  if (!panel || !przyciski) return;
  przyciski.hidden = true;
  panel.hidden = false;
  panel.innerHTML = `
    <h2>${escapeHtml(tytul)}</h2>
    <p>${escapeHtml(opis)}</p>
    <div class="przyciski">
      ${akcje
        .map((a, i) => `<button class="btn ${a.klasa ?? ""}" data-akcja="${i}">${escapeHtml(a.etykieta)}</button>`)
        .join("")}
    </div>
  `;
  panel.querySelectorAll<HTMLButtonElement>("button[data-akcja]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      panel.querySelectorAll("button").forEach((b) => (b.disabled = true));
      await akcje[Number(btn.dataset.akcja)].dzialanie();
    });
  });
}

function zamknijPytanie(): void {
  const panel = document.getElementById("pytanie");
  const przyciski = document.getElementById("przyciski");
  if (panel) {
    panel.hidden = true;
    panel.innerHTML = "";
  }
  if (przyciski) przyciski.hidden = false;
}

async function render(): Promise<void> {
  wstrzyknijStyle();
  ekran(await sendMessage<RecordingState>({ type: "GET_STATE" }));
}

function ekran(state: RecordingState): void {
  if (!state.hasConsent) {
    app.innerHTML = `
      <div class="pasek"><span class="kropka"></span><span class="tytul">Recommendation Choice Logger</span></div>
      <p class="opis">
        Brak aktywnego uczestnika. Zgodę zbierz osobno, a potem utwórz uczestnika —
        dostanie nowy kod i czysty zapis danych.
      </p>
      <div class="przyciski">
        <button class="btn btn-glowny" id="nowyBtn">Nowy uczestnik</button>
      </div>
    `;
    document.getElementById("nowyBtn")!.addEventListener("click", async () => {
      await sendMessage({ type: "NEW_PARTICIPANT" });
      void render();
    });
    return;
  }

  const nagrywa = state.isRecording;
  app.innerHTML = `
    <div class="pasek"><span class="kropka ${nagrywa ? "nagrywa" : ""}"></span><span class="tytul">Recommendation Choice Logger</span></div>

    <div class="stan">
      <span>${nagrywa ? "Nagrywanie włączone" : "Nagrywanie zatrzymane"}</span>
      <span class="licznik">Zdarzeń: ${state.eventCount}</span>
    </div>

    <label class="pole">Tryb sesji
      <select id="tryb" ${nagrywa ? "disabled" : ""}>
        <option value="passive" ${state.mode === "passive" ? "selected" : ""}>Pasywny — tylko obserwacja</option>
        <option value="active" ${state.mode === "active" ? "selected" : ""}>Aktywny — z wprowadzaniem treści</option>
      </select>
      ${nagrywa ? '<span class="podpowiedz">Tryb można zmienić dopiero po zatrzymaniu nagrywania.</span>' : ""}
    </label>

    <div id="zdrowie" class="zdrowie"></div>

    <div class="przyciski" id="przyciski">
      <button class="btn ${nagrywa ? "btn-obrys" : "btn-glowny"}" id="nagrywajBtn">
        ${nagrywa ? "Zatrzymaj nagrywanie" : "Rozpocznij nagrywanie"}
      </button>
      <button class="btn" id="wyslijBtn" hidden>Wyślij dane na serwer</button>
      <button class="btn" id="eksportBtn">Eksportuj dane (JSON)</button>
      <div class="rozdzielacz"></div>
      <button class="btn" id="zakonczBtn">Zakończ badanie uczestnika</button>
      <button class="btn btn-obrys" id="nowyBtn">Nowy uczestnik</button>
    </div>

    <div id="pytanie" class="pytanie" hidden></div>
  `;
  void odswiezZdrowie();

  document.getElementById("tryb")!.addEventListener("change", async (zdarzenie) => {
    const value = (zdarzenie.target as HTMLSelectElement).value as Mode;
    await sendMessage({ type: "SET_MODE", value });
    void render();
  });

  document.getElementById("nagrywajBtn")!.addEventListener("click", async () => {
    await sendMessage({ type: "SET_RECORDING", value: !nagrywa });
    void render();
  });

  document.getElementById("wyslijBtn")!.addEventListener("click", async (zdarzenie) => {
    const btn = zdarzenie.currentTarget as HTMLButtonElement;
    btn.disabled = true;
    btn.textContent = "Wysyłanie…";
    await sendMessage({ type: "SYNC_NOW" });
    btn.disabled = false;
    btn.textContent = "Wyślij dane na serwer";
    void odswiezZdrowie();
  });

  document.getElementById("eksportBtn")!.addEventListener("click", async () => {
    const dane = await sendMessage<ExportBundle>({ type: "EXPORT", format: "json" });
    const blob = new Blob([JSON.stringify(dane, null, 2)], { type: "application/json" });
    chrome.downloads.download({ url: URL.createObjectURL(blob), filename: `${nazwaPliku(dane)}.json` });
  });

  document.getElementById("zakonczBtn")!.addEventListener("click", () =>
    void potwierdzUsuwajaca(
      "Zakończyć badanie uczestnika?",
      "Dane tego uczestnika zostaną usunięte z przeglądarki. Wyślij je lub wyeksportuj wcześniej. Tej operacji nie można cofnąć.",
      "Zakończ badanie",
      async () => {
        await sendMessage({ type: "END_STUDY" });
        void render();
      }
    )
  );

  document.getElementById("nowyBtn")!.addEventListener("click", () =>
    void potwierdzUsuwajaca(
      "Przejść do nowego uczestnika?",
      "Dane obecnego uczestnika zostaną usunięte, a nowy uczestnik dostanie czysty zapis. Tej operacji nie można cofnąć.",
      "Nowy uczestnik",
      async () => {
        await sendMessage({ type: "NEW_PARTICIPANT" });
        void render();
      }
    )
  );
}


async function potwierdzUsuwajaca(
  tytul: string,
  opisPusty: string,
  etykieta: string,
  wykonaj: () => Promise<void>
): Promise<void> {
  const report = await sendMessage<HealthReport>({ type: "GET_HEALTH" });
  const czekaja = report.syncEnabled && report.pending > 0;

  const akcje: Akcja[] = [{ etykieta: "Anuluj", dzialanie: zamknijPytanie }];
  if (czekaja) {
    akcje.push({
      etykieta: "Najpierw wyślij",
      klasa: "btn-glowny",
      dzialanie: async () => {
        await sendMessage({ type: "SYNC_NOW" });
        const po = await sendMessage<HealthReport>({ type: "GET_HEALTH" });
        if (po.pending === 0) {
          await wykonaj();
          return;
        }
        pokazPytanie(
          "Wysyłka się nie powiodła",
          `W kolejce nadal czeka ${po.pending} rekordów. Sprawdź, czy serwer działa, albo wyeksportuj dane do pliku.`,
          [
            { etykieta: "Wróć", dzialanie: zamknijPytanie },
            { etykieta: `${etykieta} mimo to`, klasa: "btn-obrys", dzialanie: wykonaj }
          ]
        );
      }
    });
  }
  akcje.push({ etykieta, klasa: "btn-obrys", dzialanie: wykonaj });

  const opis = czekaja
    ? `W kolejce czeka ${report.pending} rekordów — po tej operacji przepadną. Wyślij je wcześniej.`
    : opisPusty;
  pokazPytanie(tytul, opis, akcje);
}

void render();