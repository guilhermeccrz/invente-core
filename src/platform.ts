import { defaultSettings, type PlatformSettings, type ProviderId } from "./aggregators.js";
import type { Store } from "./store.js";

export async function loadSettings(store: Store): Promise<PlatformSettings> {
  const stored = await store.readPlatform();
  const base = defaultSettings();
  if (!stored || typeof stored !== "object") return base;
  const doc = stored as Partial<PlatformSettings>;
  return {
    providers: {
      runware: doc.providers?.runware ?? base.providers.runware,
      pod: doc.providers?.pod ?? base.providers.pod,
    },
    routes: { ...base.routes, ...(doc.routes || {}) },
    prices: { ...base.prices, ...(doc.prices || {}) },
    checked_at: doc.checked_at ?? null,
  };
}

export async function saveSettings(store: Store, settings: PlatformSettings): Promise<void> {
  await store.savePlatform(settings);
}

export function providerEnabled(settings: PlatformSettings, provider: ProviderId): boolean {
  return settings.providers[provider] === true;
}
