import { defineManifest } from "@crxjs/vite-plugin";
import { SYNC_CONFIG } from "./src/shared/config";


const syncHost = SYNC_CONFIG.enabled
  ? [`${new URL(SYNC_CONFIG.endpoint).protocol}//${new URL(SYNC_CONFIG.endpoint).hostname}/*`]
  : [];


export default defineManifest({
  manifest_version: 3,
  name: "Recommendation Choice Logger",
  description:
    "Narzędzie badawcze obserwujące i zapisujące  interakcje użytkownika z rekomendacjami treści na Youtube.",
  version: "0.1.0",

  permissions: ["storage", "alarms", "downloads", "scripting"],
  host_permissions: ["https://www.youtube.com/*", ...syncHost],

  background: {
    service_worker: "src/background/service-worker.ts",
    type: "module"
  },

  content_scripts: [
    {
      matches: ["https://www.youtube.com/*"],
      js: ["src/content/index.ts"],
      run_at: "document_idle"
    }
  ],

  action: {
    default_popup: "src/popup/popup.html",
    default_title: "Recommendation Choice Logger"
  }
});
