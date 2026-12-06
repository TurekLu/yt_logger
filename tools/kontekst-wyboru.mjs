#!/usr/bin/env node

import { readFile, writeFile } from "node:fs/promises";
import { formatCzas, odtworz, skrot } from "./odtworz-lib.mjs";

export const POWIAZANIA = [
  ["participants.participantId", "sessions.participantId", "uczestnik ma wiele sesji"],
  ["sessions.sessionId", "impressions.sessionId / events.sessionId / injections.sessionId", "sesja zbiera wszystkie zapisy"],
  ["impressions.impressionId", "events.impressionId", "zdarzenie wskazuje ekspozycję, z której pochodzi"],
  ["injections.injectionId", "impressions.injectionId", "ekspozycja treści wprowadzonej wskazuje decyzję"],
  ["contents.contentId", "impressions.contentId / events.contentId", "metadane opisują treść raz, niezależnie od zdarzeń"]
];

const NAZWY_POWIERZCHNI = { sidebar: "panel boczny", home: "strona główna", search: "wyniki wyszukiwania", endscreen: "ekran końcowy", other: "inne miejsce" };
const GDZIE = { sidebar: "w panelu bocznym", home: "na stronie głównej", search: "w wynikach wyszukiwania", endscreen: "na ekranie końcowym", other: "w innym miejscu" };
const NAZWY_ZDARZEN = { play: "odtwarzanie", pause: "pauza", seek: "przewinięcie", watch_end: "koniec oglądania", like: "ocena pozytywna", dislike: "ocena negatywna", click: "wybór" };

function czytajArgumenty(argv) {
  const o = { plik: null, html: null, json: false, sesja: null, wybor: null, zSerwera: false, adres: "http://localhost:8787", kod: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--html") o.html = argv[++i];
    else if (a === "--json") o.json = true;
    else if (a === "--sesja") o.sesja = argv[++i];
    else if (a === "--wybor") o.wybor = Number(argv[++i]);
    else if (a === "--z-serwera") o.zSerwera = true;
    else if (a === "--adres") o.adres = argv[++i];
    else if (a === "--kod-badacza") o.kod = argv[++i];
    else if (!a.startsWith("--")) o.plik = a;
  }
  return o;
}

function opisMetadanych(meta) {
  if (!meta) return null;
  return [meta.title, meta.channelName, meta.category, Number.isFinite(meta.durationSec) ? `${meta.durationSec} s` : null]
    .filter(Boolean)
    .join(" · ");
}


export function zbierzKonteksty(wynik) {
  const konteksty = [];
  for (const s of wynik.sesje) {
    for (const odcinek of s.odcinki) {
      for (const zdarzenie of odcinek.zdarzenia.filter((e) => e.eventType === "click")) {
        const ekspozycja = zdarzenie.impressionId
          ? odcinek.ekspozycje.find((i) => i.impressionId === zdarzenie.impressionId) ?? null
          : null;
        const decyzja = ekspozycja?.injectionId
          ? s.wprowadzenia.find((w) => w.rekord.injectionId === ekspozycja.injectionId)?.rekord ?? null
          : null;

        const wszystkie = s.odcinki
          .flatMap((o) => o.zdarzenia)
          .filter((e) => e.timestamp > zdarzenie.timestamp && e.eventType !== "click")
          .sort((a, b) => a.timestamp - b.timestamp);
        let po;
        if (zdarzenie.impressionId) {
          po = wszystkie.filter((e) => e.impressionId === zdarzenie.impressionId);
        } else {
          po = [];
          for (const e of wszystkie) {
            if (e.eventType === "play" && e.contentId !== zdarzenie.contentId) break;
            if (e.contentId === zdarzenie.contentId) po.push(e);
          }
        }

        konteksty.push({
          sesja: s.sesja,
          odcinek,
          zdarzenie,
          ekspozycja,
          decyzja,
          metadane: wynik.meta.get(zdarzenie.contentId) ?? null,
          wspolwidoczne: odcinek.ekspozycje.filter((i) => i.impressionId !== zdarzenie.impressionId),
          reakcje: po,
          klucze: {
            sessionId: s.sesja.sessionId,
            impressionId: zdarzenie.impressionId,
            contentId: zdarzenie.contentId,
            injectionId: ekspozycja?.injectionId ?? null
          }
        });
      }
    }
  }
  return konteksty;
}

export function jakoObiekt(kontekst, meta) {
  return {
    uczestnik: kontekst.sesja.participantId,
    sesja: { sessionId: kontekst.sesja.sessionId, mode: kontekst.sesja.mode },
    wybor: {
      eventId: kontekst.zdarzenie.eventId,
      timestamp: kontekst.zdarzenie.timestamp,
      contentId: kontekst.zdarzenie.contentId,
      impressionId: kontekst.zdarzenie.impressionId,
      data: kontekst.zdarzenie.data
    },
    ekspozycjaWybrana: kontekst.ekspozycja,
    decyzjaOWprowadzeniu: kontekst.decyzja,
    metadaneWybranej: kontekst.metadane,
    pozostaleWidoczne: kontekst.wspolwidoczne.map((i) => ({
      impressionId: i.impressionId,
      contentId: i.contentId,
      position: i.position,
      surface: i.surface,
      origin: i.origin,
      metadane: meta.get(i.contentId) ?? null
    })),
    poWyborze: kontekst.reakcje.map((e) => ({ eventId: e.eventId, timestamp: e.timestamp, eventType: e.eventType, data: e.data }))
  };
}

export function jakoTekst(konteksty, meta) {
  const linie = [];
  linie.push("Powiązania między zbiorami danych");
  for (const [lewa, prawa, opis] of POWIAZANIA) linie.push(`  ${lewa}  →  ${prawa}`.padEnd(100) + `(${opis})`);
  linie.push("");
  linie.push(`Konteksty wyboru odtworzone z tych powiązań: ${konteksty.length}`);
  linie.push("");

  konteksty.forEach((k, nr) => {
    const start = k.sesja.startTime;
    linie.push("-".repeat(78));
    linie.push(
      `Wybór ${nr + 1}/${konteksty.length} · sesja ${skrot(k.sesja.sessionId)} (tryb ${k.sesja.mode === "active" ? "aktywny" : "pasywny"}) · ${formatCzas(k.zdarzenie.timestamp - start)} od początku sesji`
    );
    linie.push(
      `  klucze: sessionId=${skrot(k.klucze.sessionId)} · impressionId=${k.klucze.impressionId ? skrot(k.klucze.impressionId) : "brak"} · contentId=${k.klucze.contentId} · injectionId=${k.klucze.injectionId ? skrot(k.klucze.injectionId) : "—"}`
    );

    linie.push("  wybrany kafelek:");
    if (k.ekspozycja) {
      linie.push(
        `    pozycja ${k.ekspozycja.position} ${GDZIE[k.ekspozycja.surface] ?? `w ${k.ekspozycja.surface}`}, pochodzenie: ${k.ekspozycja.origin === "injected" ? "treść wprowadzona przez narzędzie" : "rekomendacja serwisu"}`
      );
      linie.push(`    widoczny od ${formatCzas(k.ekspozycja.timestamp - start)}, wybrany po ${Math.round((k.zdarzenie.timestamp - k.ekspozycja.timestamp) / 1000)} s`);
    } else {
      const adnotacja = k.zdarzenie.data?.hadImpression === false ? " (narzędzie odnotowało brak wcześniejszej ekspozycji)" : "";
      linie.push(`    bez powiązanej ekspozycji${adnotacja}; miejsce kliknięcia: ${k.zdarzenie.data?.surface ?? "nieznane"}, pozycja ${k.zdarzenie.data?.position ?? "—"}`);
    }
    linie.push(`    metadane: ${opisMetadanych(k.metadane) ?? "brak rekordu w contents"}`);
    if (k.decyzja) {
      linie.push(
        `    decyzja o wprowadzeniu: ${skrot(k.decyzja.injectionId)}, strategia ${k.decyzja.strategy}, ziarno ${k.decyzja.seed}, kandydatów ${k.decyzja.candidateCount}/${k.decyzja.poolSize}, pozycja zamierzona ${k.decyzja.targetPosition ?? "—"}`
      );
    }

    linie.push(`  co jeszcze było widoczne w tej odsłonie (${k.wspolwidoczne.length}):`);
    if (!k.wspolwidoczne.length) linie.push("    nic więcej nie zapisano");
    for (const i of [...k.wspolwidoczne].sort((a, b) => (a.position ?? 0) - (b.position ?? 0))) {
      const m = opisMetadanych(meta.get(i.contentId));
      const znacznik = i.origin === "injected" ? " « wprowadzona" : i.contentKind !== "video" ? ` « ${i.contentKind}` : "";
      linie.push(`    ${String(i.position).padStart(2)}. ${m ?? `${i.contentId} (bez metadanych)`}${znacznik}`);
    }

    linie.push("  po wyborze:");
    if (!k.reakcje.length) linie.push("    brak zapisanych zdarzeń");
    for (const e of k.reakcje) {
      const d = e.data ?? {};
      const szczegol =
        e.eventType === "watch_end"
          ? `: obejrzano ${Math.round(d.watchedSeconds ?? 0)} s z ${Math.round(d.duration ?? 0)} s${d.completed ? ", do końca" : ""}`
          : Number.isFinite(d.currentTime)
            ? ` w ${Math.round(d.currentTime)} s`
            : "";
      linie.push(`    ${formatCzas(e.timestamp - start)}  ${NAZWY_ZDARZEN[e.eventType] ?? e.eventType}${szczegol}`);
    }

    linie.push("  skąd to wiadomo:");
    linie.push("    wybrany kafelek ← impressionId zapisany w zdarzeniu wyboru");
    linie.push("    pozostałe widoczne ← ekspozycje tej samej sesji między tym a poprzednim odtwarzaniem");
    linie.push("    metadane ← contents po contentId");
    linie.push("    reakcje ← zdarzenia dziedziczące ten sam impressionId");
    if (k.decyzja) linie.push("    decyzja ← injections po injectionId z ekspozycji");
    linie.push("");
  });

  return linie.join("\n");
}

function esc(t) {
  return String(t).replace(/[&<>"]/g, (z) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[z]);
}

export function jakoHtml(konteksty, meta) {
  const mapa = POWIAZANIA.map(([l, p, opis]) => `<tr><td><code>${esc(l)}</code></td><td><code>${esc(p)}</code></td><td>${esc(opis)}</td></tr>`).join("");

  const karty = konteksty
    .map((k, nr) => {
      const start = k.sesja.startTime;
      const wybrany = k.ekspozycja
        ? `pozycja <strong>${k.ekspozycja.position}</strong> ${esc(GDZIE[k.ekspozycja.surface] ?? `w ${k.ekspozycja.surface}`)}, ${k.ekspozycja.origin === "injected" ? "treść wprowadzona przez narzędzie" : "rekomendacja serwisu"}; widoczny od ${formatCzas(k.ekspozycja.timestamp - start)}, wybrany po ${Math.round((k.zdarzenie.timestamp - k.ekspozycja.timestamp) / 1000)} s`
        : `bez powiązanej ekspozycji${k.zdarzenie.data?.hadImpression === false ? " (narzędzie odnotowało brak wcześniejszej ekspozycji)" : ""}`;
      const pozostale = k.wspolwidoczne.length
        ? `<ol class="kafelki">${[...k.wspolwidoczne]
            .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
            .map((i) => {
              const m = opisMetadanych(meta.get(i.contentId));
              const klasa = i.origin === "injected" ? "kafelek wprowadzona" : "kafelek";
              return `<li class="${klasa}"><span class="poz">${i.position}</span><span>${esc(m ?? `${i.contentId} (bez metadanych)`)}</span>${i.origin === "injected" ? '<span class="tag">wprowadzona</span>' : ""}</li>`;
            })
            .join("")}</ol>`
        : "<p class='brak'>nic więcej nie zapisano</p>";
      const reakcje = k.reakcje.length
        ? `<ul class="zdarzenia">${k.reakcje
            .map((e) => {
              const d = e.data ?? {};
              const szczegol =
                e.eventType === "watch_end"
                  ? `: obejrzano ${Math.round(d.watchedSeconds ?? 0)} s z ${Math.round(d.duration ?? 0)} s`
                  : Number.isFinite(d.currentTime)
                    ? ` w ${Math.round(d.currentTime)} s`
                    : "";
              return `<li><span class="czas">${formatCzas(e.timestamp - start)}</span> ${esc((NAZWY_ZDARZEN[e.eventType] ?? e.eventType) + szczegol)}</li>`;
            })
            .join("")}</ul>`
        : "<p class='brak'>brak zapisanych zdarzeń</p>";
      const decyzja = k.decyzja
        ? `<p class="decyzja">decyzja <code>${esc(skrot(k.decyzja.injectionId))}</code>: strategia ${esc(k.decyzja.strategy)}, ziarno ${k.decyzja.seed}, kandydatów ${k.decyzja.candidateCount}/${k.decyzja.poolSize}, pozycja zamierzona ${k.decyzja.targetPosition ?? "—"}</p>`
        : "";

      return `<article class="karta">
<h2>Wybór ${nr + 1} <span class="meta">sesja ${esc(skrot(k.sesja.sessionId))} · tryb ${k.sesja.mode === "active" ? "aktywny" : "pasywny"} · ${formatCzas(k.zdarzenie.timestamp - start)}</span></h2>
<p class="klucze"><code>sessionId=${esc(skrot(k.klucze.sessionId))}</code> <code>impressionId=${esc(k.klucze.impressionId ? skrot(k.klucze.impressionId) : "brak")}</code> <code>contentId=${esc(k.klucze.contentId)}</code> <code>injectionId=${esc(k.klucze.injectionId ? skrot(k.klucze.injectionId) : "—")}</code></p>
<h3>Wybrany kafelek</h3>
<p>${wybrany}</p>
<p class="tytul">${esc(opisMetadanych(k.metadane) ?? "brak rekordu w contents")}</p>
${decyzja}
<h3>Co jeszcze było widoczne</h3>
${pozostale}
<h3>Co nastąpiło po wyborze</h3>
${reakcje}
</article>`;
    })
    .join("");

  return `<!DOCTYPE html>
<html lang="pl"><head><meta charset="utf-8"><title>Kontekst wyboru — powiązania danych</title>
<style>
body { font:15px/1.55 "Segoe UI",system-ui,sans-serif; color:#1a1a1a; max-width:50rem; margin:2rem auto; padding:0 1.25rem; }
h1 { font-size:1.4rem; margin:0 0 1rem; }
h2 { font-size:1.05rem; margin:0 0 .35rem; }
h3 { font-size:.85rem; text-transform:uppercase; letter-spacing:.05em; color:#6b6b6b; margin:1rem 0 .3rem; }
.meta { font-weight:400; color:#6b6b6b; font-size:.85rem; }
table.mapa { border-collapse:collapse; width:100%; font-size:.85rem; margin-bottom:2rem; }
table.mapa td { border:1px solid #e3e3e3; padding:.3rem .5rem; vertical-align:top; }
code { background:#f3f4f6; padding:.05rem .25rem; border-radius:3px; font-size:.85em; }
.karta { border:1px solid #e3e3e3; border-radius:6px; padding:1rem 1.25rem; margin-bottom:1.25rem; }
.klucze code { margin-right:.35rem; }
.tytul { font-weight:600; margin:.2rem 0; }
.decyzja { font-size:.85rem; color:#78350f; background:#fffbf3; border-left:3px solid #b45309; padding:.35rem .6rem; }
ol.kafelki { list-style:none; margin:.25rem 0; padding:0; }
ol.kafelki li { display:flex; gap:.5rem; align-items:baseline; border:1px solid #e3e3e3; border-radius:4px; padding:.25rem .5rem; margin-bottom:.2rem; }
ol.kafelki li.wprowadzona { border-color:#b45309; background:#fffbf3; }
.poz { color:#6b6b6b; min-width:1.4rem; text-align:right; font-variant-numeric:tabular-nums; }
.tag { font-size:.7rem; text-transform:uppercase; background:#fde68a; color:#78350f; padding:.1rem .35rem; border-radius:3px; }
ul.zdarzenia { list-style:none; margin:.25rem 0; padding:0; }
.czas { color:#6b6b6b; font-variant-numeric:tabular-nums; margin-right:.4rem; font-size:.85rem; }
.brak { color:#6b6b6b; font-style:italic; font-size:.85rem; }
@media print { body { max-width:none; } .karta { break-inside:avoid; } }
</style></head>
<body>
<h1>Kontekst wyboru odtworzony z powiązanych zbiorów</h1>
<table class="mapa"><tbody>${mapa}</tbody></table>
${karty}
</body></html>`;
}

async function wczytaj(o) {
  if (o.zSerwera) {
    if (!o.kod) throw new Error("Pobranie danych z serwera wymaga --kod-badacza.");
    const odpowiedz = await fetch(new URL("/export", o.adres), { headers: { "x-admin-code": o.kod } });
    if (!odpowiedz.ok) throw new Error(`Serwer odpowiedział ${odpowiedz.status}.`);
    return odpowiedz.json();
  }
  if (!o.plik) throw new Error("Podaj plik eksportu albo użyj --z-serwera.");
  return JSON.parse(await readFile(o.plik, "utf8"));
}

async function main() {
  const o = czytajArgumenty(process.argv.slice(2));
  const wynik = odtworz(await wczytaj(o));
  if (o.sesja) wynik.sesje = wynik.sesje.filter((s) => s.sesja.sessionId.startsWith(o.sesja));

  let konteksty = zbierzKonteksty(wynik);
  if (Number.isFinite(o.wybor)) konteksty = konteksty.slice(o.wybor - 1, o.wybor);
  if (!konteksty.length) throw new Error("Nie znalazłem żadnego wyboru w tych danych.");

  if (o.json) {
    console.log(JSON.stringify(konteksty.map((k) => jakoObiekt(k, wynik.meta)), null, 2));
  } else {
    console.log(jakoTekst(konteksty, wynik.meta));
  }
  if (o.html) {
    await writeFile(o.html, jakoHtml(konteksty, wynik.meta), "utf8");
    console.log(`Zapisano stronę: ${o.html}`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((blad) => {
    console.error(`Błąd: ${blad.message}`);
    process.exitCode = 2;
  });
}
