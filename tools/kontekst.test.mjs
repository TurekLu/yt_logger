import test from "node:test";
import assert from "node:assert/strict";
import { jakoHtml, jakoObiekt, jakoTekst, zbierzKonteksty, POWIAZANIA } from "../kontekst-wyboru.mjs";
import { odtworz } from "../odtworz-lib.mjs";
import { budujDaneDemo } from "./dane-demo.mjs";

const wynik = odtworz(budujDaneDemo());
const konteksty = zbierzKonteksty(wynik).filter((k) => k.sesja.mode === "active");

test("każdy wybór z sesji daje jeden połączony kontekst", () => {
  const wybory = budujDaneDemo().events.filter((e) => e.eventType === "click" && e.sessionId.startsWith("s-a1b2"));
  assert.equal(konteksty.length, wybory.length);
});

test("kontekst wskazuje to wystąpienie kafelka, które zostało wybrane", () => {
  const k = konteksty.find((x) => x.zdarzenie.contentId === "vidBeta0002");
  assert.equal(k.ekspozycja.surface, "sidebar");
  assert.equal(k.ekspozycja.position, 2);
  // Pozostałe widoczne pochodzą z tej samej odsłony, nie z całej sesji.
  assert.ok(k.wspolwidoczne.length >= 1);
  assert.ok(k.wspolwidoczne.every((i) => i.impressionId !== k.ekspozycja.impressionId));
  assert.ok(k.wspolwidoczne.some((i) => i.origin === "injected"), "w tej odsłonie była też treść wprowadzona");
});

test("wybór treści wprowadzonej dociąga decyzję i jej parametry", () => {
  const k = konteksty.find((x) => x.ekspozycja?.origin === "injected");
  assert.equal(k.decyzja.injectionId, k.ekspozycja.injectionId);
  assert.equal(k.decyzja.targetPosition, k.ekspozycja.position);
  assert.ok(Number.isFinite(k.decyzja.seed));
});

test("po wyborze pokazują się tylko zdarzenia dziedziczące tę samą ekspozycję", () => {
  for (const k of konteksty.filter((x) => x.zdarzenie.impressionId)) {
    assert.ok(k.reakcje.every((e) => e.impressionId === k.zdarzenie.impressionId));
    assert.ok(k.reakcje.every((e) => e.timestamp > k.zdarzenie.timestamp));
    assert.ok(k.reakcje.every((e) => e.eventType !== "click"));
  }
});

test("wybór bez ekspozycji dopasowuje reakcje po treści i urywa je na innym materiale", () => {
  const k = konteksty.find((x) => !x.zdarzenie.impressionId && x.zdarzenie.contentId === "vidZeta0006");
  assert.ok(k, "kliknięcie przed upływem czasu widoczności zostaje w danych");
  assert.ok(k.reakcje.length > 0);
  assert.ok(k.reakcje.every((e) => e.contentId === "vidZeta0006"));
});

test("połączony rekord nadaje się do wklejenia jako przykład", () => {
  const obiekt = jakoObiekt(konteksty[0], wynik.meta);
  assert.ok(obiekt.sesja.sessionId && obiekt.wybor.eventId);
  assert.ok(Array.isArray(obiekt.pozostaleWidoczne));
  assert.ok(JSON.stringify(obiekt).length > 100);
});

test("wydruk tekstowy zaczyna się mapą powiązań", () => {
  const tekst = jakoTekst(konteksty, wynik.meta);
  assert.match(tekst, /Powiązania między zbiorami danych/);
  for (const [lewa] of POWIAZANIA) assert.ok(tekst.includes(lewa), lewa);
  assert.match(tekst, /skąd to wiadomo/);
});

test("strona HTML nie wstawia surowych znaczników z danych", () => {
  const zepsute = budujDaneDemo();
  zepsute.contents[0].title = '<img src=x onerror="alert(1)">';
  const html = jakoHtml(zbierzKonteksty(odtworz(zepsute)), odtworz(zepsute).meta);
  assert.match(html, /^<!DOCTYPE html>/);
  // Treść z danych trafia na stronę jako tekst, nie jako znacznik.
  assert.ok(!html.includes("<img src=x"));
  assert.match(html, /&lt;img src=x/);
});
