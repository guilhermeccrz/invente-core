import { loadConfig } from "./config.js";
import { executeComfy } from "./comfy.js";
import { comfyReady } from "./podHealth.js";
import { disabledMailer } from "./email/notify.js";
import { resendMailer } from "./email/resend.js";
import { exchangeGoogleCode } from "./providers.js";
import { readSecret } from "./secrets.js";
import { listen } from "./server.js";
import { memoryStore } from "./store.js";
import type { Deps } from "./app.js";
import { extractLastFrame, stitchClips } from "./ffmpeg.js";
import { CATALOG } from "./catalog.js";
import { startPriceBot } from "./prices.js";
import { readFileSync } from "node:fs";

loadLocalEnv();
const config = loadConfig();

const deps: Deps = {
  config,
  store: memoryStore(),
  mailer: config.resendApiKey === "local"
    ? { async send(mail) { console.log(mail.text); } }
    : config.resendApiKey
      ? resendMailer(config.resendApiKey, config.emailFrom)
      : disabledMailer(),
  now: () => new Date(),
  enqueue: async () => "skipped",
  runPod: (input) => executeComfy(input),
  readPodToken: async (name) => (config.dataBackend === "firestore" ? readSecret(config.projectId, name) : config.podToken),
  probePod: async (pod, token) => comfyReady(pod.base_url, token),
  loadMedia: async () => {
    throw new Error("storage_nao_configurado");
  },
  signMedia: async () => {
    throw new Error("storage_nao_configurado");
  },
  deleteMedia: async () => {
    throw new Error("storage_nao_configurado");
  },
  saveMedia: async () => {
    throw new Error("storage_nao_configurado");
  },
  exchangeGoogleCode: (code) => exchangeGoogleCode(config, code),
  extractLastFrame,
  stitchClips,
};

if (config.dataBackend === "firestore") {
  const { firestoreStore } = await import("./gcp/firestore.js");
  const { mediaDeleter, mediaLoader, mediaSaver, mediaSigner, taskEnqueuer } = await import("./gcp/clients.js");
  deps.store = firestoreStore(config.projectId);
  deps.enqueue = taskEnqueuer(config);
  deps.saveMedia = mediaSaver(config);
  deps.loadMedia = mediaLoader(config);
  deps.signMedia = mediaSigner(config);
  deps.deleteMedia = mediaDeleter(config);
}

if (config.dataBackend !== "firestore") {
  await deps.store.savePod({
    id: "local-1",
    name: "local",
    enabled: true,
    base_url: "http://127.0.0.1:9",
    token_secret: "local",
    max_concurrent: 1,
    workflows: CATALOG.map((item) => item.id),
    image_timeout_seconds: 30,
    video_timeout_seconds: 30,
  });
}

if (config.role === "api") startPriceBot(deps.store, deps.now);

await listen(deps, config.port);
console.log(`invente-core ${config.role} na porta ${config.port}`);

function loadLocalEnv(): void {
  try {
    const text = readFileSync(".env", "utf8");
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
      const index = trimmed.indexOf("=");
      const key = trimmed.slice(0, index).trim();
      const value = trimmed.slice(index + 1).trim().replace(/^"|"$/g, "");
      if (key && process.env[key] === undefined) process.env[key] = value;
    }
  } catch {
    // Sem .env local, vale o ambiente do processo.
  }
}
