import { findRunwareModel, generationCost, markupFor, modelSettingsOf, priceKey, specOf, tokensForCost, RUNWARE_MODELS, type PlatformSettings } from "./aggregators.js";
import { offersForPods, resolveChoice, type Quote, type Rates, type ResolvedChoice } from "./pricing.js";
import { providerEnabled } from "./platform.js";

export type PublicOffer = Quote & {
  provider: string;
  cost_usd: number;
  list_usd: number;
  markup: number;
  badges: string[];
};

export function publicOffers(pods: { enabled: boolean; workflows: string[] }[], rates: Rates, settings: PlatformSettings): PublicOffer[] {
  const offers: PublicOffer[] = [];
  if (providerEnabled(settings, "runware")) {
    for (const model of RUNWARE_MODELS) {
      if ((settings.routes[model.id] || "runware") !== "runware") continue;
      offers.push(quoteRunware(model.id, rates, settings));
    }
    const image = offers.find((item) => item.kind === "image");
    const video = offers.find((item) => item.kind === "video");
    if (image) offers.push({ ...image, id: "image_auto", mode: "auto", label: "Auto", runs: image.id });
    if (video) offers.push({ ...video, id: "video_auto", mode: "auto", label: "Auto", runs: video.id });
  }
  if (providerEnabled(settings, "pod")) {
    for (const quote of offersForPods(pods, rates)) {
      offers.push({ ...quote, provider: "pod", cost_usd: quote.gpu_usd, list_usd: quote.gpu_usd, markup: rates.margin, badges: [] });
    }
  }
  return offers;
}

export function quoteRunware(id: string, rates: Rates, settings: PlatformSettings, input: { seconds?: number | null; resolution?: string | null; audio?: boolean | null } = {}): PublicOffer {
  const model = findRunwareModel(id);
  if (!model) throw new Error("workflow_invalido");
  const price = settings.prices[priceKey("runware", model.id)] || model.fallback;
  const cost = generationCost(model, price, {
    seconds: input.seconds ?? model.default_seconds,
    resolution: input.resolution ?? model.default_resolution,
    audio: input.audio ?? model.default_audio,
  });
  const markup = markupFor(model);
  const tokens = tokensForCost(cost, rates.tokenUsd, markup);
  return {
    id: model.id,
    kind: model.kind,
    mode: "manual",
    label: model.label,
    runs: model.id,
    tokens,
    usd: Math.round(tokens * rates.tokenUsd * 1_000_000) / 1_000_000,
    average_seconds: model.kind === "video" ? 180 : 20,
    gpu_usd: 0,
    market_usd: price.list_usd,
    needs: { prompt: model.prompt, image: model.image, video: model.video },
    settings: modelSettingsOf(model),
    provider: "runware",
    cost_usd: cost,
    list_usd: price.list_usd,
    markup,
    badges: model.badges,
  };
}

export function resolveOffer(id: string, rates: Rates, settings: PlatformSettings, input: { seconds?: number | null; resolution?: string | null; audio?: boolean | null } = {}): ResolvedChoice | null {
  if ((id === "image_auto" || id === "video_auto") && providerEnabled(settings, "runware") && !providerEnabled(settings, "pod")) {
    const kind = id === "image_auto" ? "image" : "video";
    const first = RUNWARE_MODELS.find((model) => model.kind === kind && (settings.routes[model.id] || "runware") === "runware");
    if (!first) return null;
    const quote = quoteRunware(first.id, rates, settings, input);
    return { requested: id, workflow: first.id, mode: "auto", kind, tokens: quote.tokens, spec: specOf(first) };
  }
  const model = findRunwareModel(id);
  if (model) {
    if (!providerEnabled(settings, "runware") || (settings.routes[model.id] || "runware") !== "runware") return null;
    const quote = quoteRunware(model.id, rates, settings, input);
    return { requested: id, workflow: model.id, mode: "manual", kind: model.kind, tokens: quote.tokens, spec: specOf(model) };
  }
  if (!providerEnabled(settings, "pod")) return null;
  return resolveChoice(id, rates);
}
