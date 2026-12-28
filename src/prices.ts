import { PRICE_TTL_MS, RUNWARE_MODELS, priceKey, quoteFromPricing, type PlatformSettings, type PricingBlock } from "./aggregators.js";
import { loadSettings, saveSettings } from "./platform.js";
import type { Store } from "./store.js";

let refreshing: Promise<PlatformSettings> | null = null;

export async function ensurePrices(store: Store, now: Date, force = false): Promise<PlatformSettings> {
  const settings = await loadSettings(store);
  const checked = settings.checked_at ? Date.parse(settings.checked_at) : 0;
  if (!force && checked && now.getTime() - checked < PRICE_TTL_MS) return settings;
  if (!refreshing) refreshing = refreshPrices(store, now).finally(() => { refreshing = null; });
  return refreshing;
}

export async function refreshPrices(store: Store, now: Date): Promise<PlatformSettings> {
  const settings = await loadSettings(store);
  for (const model of RUNWARE_MODELS) {
    try {
      const schema = await fetch(`https://runware.ai/docs/models/${model.slug}/schema.json`).then((response) => {
        if (!response.ok) throw new Error("schema");
        return response.json() as Promise<{ info?: { "x-pricing"?: PricingBlock } }>;
      });
      settings.prices[priceKey("runware", model.id)] = quoteFromPricing(model, schema.info?.["x-pricing"] || null, now);
    } catch {
      settings.prices[priceKey("runware", model.id)] = settings.prices[priceKey("runware", model.id)] || model.fallback;
    }
  }
  settings.checked_at = now.toISOString();
  await saveSettings(store, settings);
  return settings;
}

export function startPriceBot(store: Store, now: () => Date): void {
  const tick = () => {
    void ensurePrices(store, now(), true).catch(() => undefined);
  };
  tick();
  setInterval(tick, PRICE_TTL_MS).unref?.();
}
