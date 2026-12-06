#!/usr/bin/env node

import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { buildPoolItem, fromApiItem, fromYtdlp, parseLinksFile } from "./pool-lib.mjs";

const run = promisify(execFile);
const root = (rel) => fileURLToPath(new URL(rel, import.meta.url));

export async function fetchFromApi(ids, { key, fetchImpl = fetch }) {
  const result = new Map();
  for (let i = 0; i < ids.length; i += 50) {
    const batch = ids.slice(i, i + 50);
    const url = new URL("https://www.googleapis.com/youtube/v3/videos");
    url.searchParams.set("part", "snippet,contentDetails,statistics");
    url.searchParams.set("id", batch.join(","));
    url.searchParams.set("key", key);
    const response = await fetchImpl(url);
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw new Error(`YouTube API odpowiedziało ${response.status}. ${body.slice(0, 200)}`);
    }
    const json = await response.json();
    for (const item of json.items ?? []) result.set(item.id, fromApiItem(item));
  }
  return result;
}

export async function fetchFromYtdlp(ids, { exec = run, command = "yt-dlp" } = {}) {
  const result = new Map();
  for (const id of ids) {
    try {
      const { stdout } = await exec(
        command,
        ["--dump-json", "--no-warnings", "--skip-download", `https://www.youtube.com/watch?v=${id}`],
        { maxBuffer: 50 * 1024 * 1024, timeout: 60000 }
      );
      result.set(id, fromYtdlp(JSON.parse(stdout)));
    } catch {
    }
  }
  return result;
}

export async function buildPool(linksText, fetchMetas, now = new Date()) {
  const { entries, problems } = parseLinksFile(linksText);
  const metas = entries.length ? await fetchMetas(entries.map((e) => e.id)) : new Map();
  const items = [];
  const report = [];
  for (const entry of entries) {
    const built = buildPoolItem(metas.get(entry.id), entry, now);
    if (built.error) {
      report.push({ line: entry.line, id: entry.id, status: "błąd", detail: built.error });
      continue;
    }
    items.push(built.item);
    report.push({
      line: entry.line,
      id: entry.id,
      status: built.warnings.length ? "sprawdź" : "ok",
      detail: built.warnings.length ? built.warnings.join("; ") : `${built.item.title} (${built.item.category})`
    });
  }
  for (const p of problems) report.push({ line: p.line, id: "", status: "błąd", detail: `${p.problem}: ${p.text}` });
  report.sort((a, b) => a.line - b.line);
  return { items, report };
}

async function main() {
  const args = process.argv.slice(2);
  const option = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const linksPath = option("--linki") ?? root("./pool-linki.txt");
  const outPath = option("--wyjscie") ?? root("../src/active/pool.json");
  let source = option("--zrodlo");
  if (!source) source = process.env.YOUTUBE_API_KEY ? "api" : "ytdlp";

  let fetchMetas;
  if (source === "api") {
    if (!process.env.YOUTUBE_API_KEY) {
      console.error("Brak klucza: ustaw zmienną YOUTUBE_API_KEY albo użyj --zrodlo ytdlp.");
      process.exit(2);
    }
    fetchMetas = (ids) => fetchFromApi(ids, { key: process.env.YOUTUBE_API_KEY });
  } else if (source === "ytdlp") {
    fetchMetas = (ids) => fetchFromYtdlp(ids);
  } else {
    console.error(`Nieznane źródło: ${source}. Dozwolone: api, ytdlp.`);
    process.exit(2);
  }

  const { items, report } = await buildPool(await readFile(linksPath, "utf8"), fetchMetas);
  for (const r of report) {
    console.log(`${String(r.line).padStart(3)}  ${r.status.padEnd(6)} ${r.id.padEnd(11)} ${r.detail}`);
  }
  const errors = report.filter((r) => r.status === "błąd").length;
  const toCheck = report.filter((r) => r.status === "sprawdź").length;
  console.log(`\nPoprawnych: ${items.length}, do sprawdzenia: ${toCheck}, błędów: ${errors}.`);

  if (args.includes("--dry-run")) return console.log("Tryb --dry-run: nic nie zapisano.");
  if (items.length === 0) {
    console.error("Brak poprawnych pozycji: pool.json nie został zmieniony.");
    process.exit(1);
  }
  if (errors > 0 && !args.includes("--pomin-bledy")) {
    console.error("Są błędy, więc pool.json nie został zmieniony. Popraw linki albo użyj --pomin-bledy.");
    process.exit(1);
  }

  let opis = "";
  try {
    opis = JSON.parse(await readFile(outPath, "utf8")).opis ?? "";
  } catch {
    // brak poprzedniego pliku
  }
  const pool = {
    opis:
      opis ||
      "Pula treści do wstrzykiwania w trybie aktywnym. Generowana z tools/pool-linki.txt poleceniem: node tools/build-pool.mjs. Nie edytuj ręcznie, bo zmiany znikną przy następnym uruchomieniu.",
    zrodlo: source,
    pobrano: new Date().toISOString().slice(0, 10),
    items
  };
  await writeFile(outPath, JSON.stringify(pool, null, 2) + "\n", "utf8");
  console.log(`Zapisano ${items.length} pozycji do ${outPath}. Zbuduj wtyczkę (npm run build) i przeładuj ją.`);
  if (errors > 0) process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => {
    console.error(err.message ?? err);
    process.exit(1);
  });
}
