import type { CatalogItem, MediaKind } from "./catalog.js";
import type { ModelSettings } from "./workflow.js";

export const MARKUP = 3;

export function markupFor(model: { id: string; kind: string }): number {
  if (model.kind === "image") return 4;
  if (model.id === "seedance-2-6-flash" || model.id === "minimax-h3-max" || model.id === "pixverse-7" || model.id === "muse-video-2") return 2.1;
  return 1.7;
}
export const PRICE_TTL_MS = 15 * 60 * 1000;

export type ProviderId = "runware" | "pod";

export type ProviderInfo = {
  id: ProviderId;
  label: string;
  kind: "aggregator" | "pod";
};

export const PROVIDERS: ProviderInfo[] = [
  { id: "runware", label: "Runware", kind: "aggregator" },
  { id: "pod", label: "Pod", kind: "pod" },
];

export type Rate = {
  amount: number;
  unit: string;
  label?: string;
  saleAmount?: number;
};

export type PricingBlock = {
  basis?: string;
  rates?: Rate[];
  measured?: { configuration: string; price: number }[];
  examples?: { configuration: string; price: number }[];
  sale?: { endsAt?: string };
};

export type PriceQuote = {
  list_usd: number;
  cost_usd: number;
  unit: "image" | "second";
  resolution: string;
  seconds: number;
  display: string;
};

export type ModelOption = {
  id: string;
  label: string;
  kind: MediaKind;
  slug: string;
  remote: string;
  prompt: "required" | "optional";
  image: "required" | "optional" | "no";
  video: "required" | "optional" | "no";
  last_frame: boolean;
  frames_exclusive: boolean;
  reference_images: number;
  reference_videos: number;
  seconds?: number[];
  default_seconds?: number;
  resolutions?: string[];
  default_resolution?: string;
  aspects?: { id: string; label: string }[];
  default_aspect?: string;
  qualities?: string[];
  default_quality?: string;
  modes?: string[];
  default_mode?: string;
  audio?: boolean;
  default_audio?: boolean;
  formats?: string[];
  default_format?: string;
  fallback: PriceQuote;
  badges: string[];
};

const ASPECTS = [
  { id: "16:9", label: "16:9" },
  { id: "9:16", label: "9:16" },
  { id: "1:1", label: "1:1" },
  { id: "4:3", label: "4:3" },
  { id: "3:4", label: "3:4" },
  { id: "21:9", label: "21:9" },
];

const RUNWAY_ASPECTS = ASPECTS.filter((item) => item.id !== "21:9");

function imageModel(partial: Partial<ModelOption> & Pick<ModelOption, "id" | "label" | "slug" | "remote" | "reference_images" | "fallback">): ModelOption {
  return {
    kind: "image",
    prompt: "required",
    image: partial.reference_images > 0 ? "optional" : "no",
    video: "no",
    last_frame: false,
    frames_exclusive: false,
    reference_videos: 0,
    formats: ["JPG", "PNG", "WEBP"],
    default_format: "JPG",
    aspects: ASPECTS,
    default_aspect: "1:1",
    badges: [],
    ...partial,
  };
}

function videoModel(partial: Partial<ModelOption> & Pick<ModelOption, "id" | "label" | "slug" | "remote" | "image" | "video" | "last_frame" | "frames_exclusive" | "reference_images" | "reference_videos" | "fallback">): ModelOption {
  return {
    kind: "video",
    prompt: "required",
    formats: ["MP4", "WEBM", "MOV"],
    default_format: "MP4",
    aspects: ASPECTS,
    default_aspect: "16:9",
    badges: [],
    ...partial,
  };
}

function quote(list: number, unit: PriceQuote["unit"], resolution: string, seconds: number, display: string): PriceQuote {
  return { list_usd: list, cost_usd: list, unit, resolution, seconds, display };
}

export const RUNWARE_MODELS: ModelOption[] = [
  imageModel({
    id: "flux-3-1-image",
    label: "FLUX 3.1 Image",
    slug: "bfl-flux-3-1-image",
    remote: "bfl:flux@3.1-image",
    reference_images: 10,
    resolutions: ["1K", "1.5K", "2K", "2.5K", "3.5K", "4K"],
    default_resolution: "1K",
    modes: ["quality", "fast"],
    default_mode: "quality",
    badges: ["TOP", "NEW"],
    fallback: quote(0.03, "image", "1K", 1, "$0.03 por imagem"),
  }),
  imageModel({
    id: "gpt-image-2-6-flare",
    label: "GPT Image 2.6 Flare",
    slug: "openai-gpt-image-2-6-flare",
    remote: "openai:gpt-image@2.6-flare",
    reference_images: 16,
    qualities: ["auto", "low", "medium", "high", "xhigh", "max"],
    default_quality: "auto",
    formats: ["JPG", "PNG", "WEBP"],
    badges: ["TOP", "NEW"],
    fallback: quote(0.167, "image", "1K", 1, "cerca de $0.167 por imagem"),
  }),
  imageModel({
    id: "nano-banana-3",
    label: "Nano Banana 3",
    slug: "google-gemini-nano-banana-3",
    remote: "google:gemini-nano-banana@3",
    reference_images: 14,
    reference_videos: 10,
    video: "optional",
    resolutions: ["1K", "2K", "4K", "8K"],
    default_resolution: "1K",
    qualities: ["minimal", "medium", "high"],
    default_quality: "medium",
    badges: ["TOP", "NEW"],
    fallback: quote(0.0336, "image", "1K", 1, "$0.0336 por imagem"),
  }),
  imageModel({
    id: "seedream-5-5",
    label: "Seedream 5.5",
    slug: "bytedance-seedream-5-5",
    remote: "bytedance:seedream@5.5",
    reference_images: 10,
    resolutions: ["1K", "1.5K", "2K", "3K"],
    default_resolution: "1.5K",
    badges: ["NEW"],
    fallback: quote(0.02, "image", "1.5K", 1, "$0.02 por imagem"),
  }),
  imageModel({
    id: "ideogram-4-6",
    label: "Ideogram 4.6",
    slug: "ideogram-4-6",
    remote: "ideogram:4.6@0",
    reference_images: 5,
    qualities: ["very_low", "low", "medium", "high"],
    default_quality: "medium",
    badges: ["NEW"],
    fallback: quote(0.06, "image", "2K", 1, "$0.06 por imagem"),
  }),
  imageModel({
    id: "muse-image-2",
    label: "Muse Image 2",
    slug: "meta-muse-image-2",
    remote: "meta:muse@image-2",
    reference_images: 10,
    qualities: ["low", "high"],
    default_quality: "high",
    badges: ["NEW"],
    fallback: quote(0.01, "image", "1K", 1, "$0.01 por imagem"),
  }),
  imageModel({
    id: "kling-image-4",
    label: "Kling Image 4.0",
    slug: "klingai-image-4-0",
    remote: "klingai:kling-image@4.0",
    reference_images: 10,
    resolutions: ["1K", "2K", "4K", "8K"],
    default_resolution: "2K",
    badges: ["NEW"],
    fallback: quote(0.063, "image", "2K", 1, "$0.063 por imagem"),
  }),
  imageModel({
    id: "flux-3-klein",
    label: "FLUX 3 Image Klein",
    slug: "bfl-flux-3-image-klein",
    remote: "bfl:flux@3-image-klein",
    reference_images: 4,
    fallback: quote(0.0024, "image", "1K", 1, "$0.0024 por imagem"),
  }),
  imageModel({
    id: "minimax-h3-image",
    label: "MiniMax H3 Image",
    slug: "minimax-h3-image",
    remote: "minimax:h3@image",
    reference_images: 16,
    resolutions: ["1K", "2K", "4K"],
    default_resolution: "1K",
    badges: ["NEW"],
    fallback: quote(0.0176, "image", "1K", 1, "cerca de $0.0176 por imagem"),
  }),
  imageModel({
    id: "nano-banana-2-1",
    label: "Nano Banana 2.1",
    slug: "google-nano-banana-2-1",
    remote: "google:nano-banana@2.1",
    reference_images: 14,
    reference_videos: 10,
    video: "optional",
    resolutions: ["1K", "2K", "4K"],
    default_resolution: "1K",
    qualities: ["minimal", "medium", "high"],
    default_quality: "minimal",
    badges: ["TOP"],
    fallback: quote(0.0336, "image", "1K", 1, "$0.0336 por imagem"),
  }),
  videoModel({
    id: "seedance-2-6",
    label: "Seedance 2.6",
    slug: "bytedance-seedance-2-6",
    remote: "bytedance:seedance@2.6",
    image: "optional",
    video: "optional",
    last_frame: true,
    frames_exclusive: true,
    reference_images: 9,
    reference_videos: 3,
    seconds: [4, 5, 6, 8, 10, 12, 15, 20, 25, 30],
    default_seconds: 5,
    resolutions: ["720p", "1080p", "4k"],
    default_resolution: "720p",
    audio: true,
    default_audio: true,
    modes: ["standard", "high"],
    default_mode: "standard",
    badges: ["TOP", "NEW"],
    fallback: quote(1.27415, "second", "720p", 5, "$0.25483 por segundo"),
  }),
  videoModel({
    id: "kling-4-5",
    label: "Kling 4.5 Preview",
    slug: "klingai-video-4-5-preview",
    remote: "klingai:kling-video@4.5-preview",
    image: "optional",
    video: "no",
    last_frame: true,
    frames_exclusive: false,
    reference_images: 0,
    reference_videos: 0,
    seconds: [3, 5, 8, 10, 15, 20, 30, 45],
    default_seconds: 5,
    resolutions: ["480p", "1080p"],
    default_resolution: "480p",
    modes: ["director", "precision"],
    default_mode: "director",
    badges: ["TOP", "NEW", "DRAFT"],
    fallback: quote(0.33, "second", "480p", 5, "$0.066 por segundo"),
  }),
  videoModel({
    id: "seedance-2-6-flash",
    label: "Seedance 2.6 Flash",
    slug: "bytedance-seedance-2-6-flash",
    remote: "bytedance:seedance@2.6-flash",
    image: "optional",
    video: "optional",
    last_frame: true,
    frames_exclusive: true,
    reference_images: 9,
    reference_videos: 3,
    seconds: [4, 5, 6, 8, 10, 12, 15, 20, 25, 30],
    default_seconds: 5,
    resolutions: ["720p", "1080p"],
    default_resolution: "720p",
    audio: true,
    default_audio: true,
    modes: ["standard", "high"],
    default_mode: "standard",
    badges: ["NEW"],
    fallback: quote(0.51185, "second", "720p", 5, "$0.10237 por segundo"),
  }),
  videoModel({
    id: "kling-4-0",
    label: "Kling 4.0",
    slug: "klingai-video-4-0",
    remote: "klingai:kling-video@4.0",
    image: "optional",
    video: "optional",
    last_frame: true,
    frames_exclusive: false,
    reference_images: 10,
    reference_videos: 3,
    seconds: [3, 5, 8, 10, 15, 20, 30],
    default_seconds: 5,
    resolutions: ["720p", "1080p", "4k"],
    default_resolution: "720p",
    modes: ["sdr", "hdr"],
    default_mode: "sdr",
    badges: ["TOP"],
    fallback: quote(0.785, "second", "720p", 5, "$0.157 por segundo"),
  }),
  videoModel({
    id: "minimax-h3-max",
    label: "MiniMax H3 Max",
    slug: "minimax-h3-max",
    remote: "minimax:h3@max",
    image: "optional",
    video: "optional",
    last_frame: true,
    frames_exclusive: false,
    reference_images: 9,
    reference_videos: 3,
    seconds: [5, 6, 8, 10, 12, 15],
    default_seconds: 5,
    resolutions: ["480p", "768p"],
    default_resolution: "768p",
    modes: ["balanced", "quality"],
    default_mode: "balanced",
    badges: ["NEW"],
    fallback: quote(0.4, "second", "768p", 5, "$0.08 por segundo"),
  }),
  videoModel({
    id: "flux-3-1-video",
    label: "FLUX 3.1 Video",
    slug: "bfl-flux-3-1-video",
    remote: "bfl:flux@3.1-video",
    image: "optional",
    video: "optional",
    last_frame: false,
    frames_exclusive: false,
    reference_images: 8,
    reference_videos: 3,
    seconds: [5, 8, 10, 15, 20],
    default_seconds: 5,
    resolutions: ["720p", "1080p", "2k", "4k"],
    default_resolution: "720p",
    modes: ["quality", "fast"],
    default_mode: "quality",
    badges: ["NEW"],
    fallback: quote(0.6, "second", "720p", 5, "$0.12 por segundo"),
  }),
  videoModel({
    id: "veo-3-1",
    label: "Veo 3.1",
    slug: "google-veo-3-1",
    remote: "google:3@2",
    image: "optional",
    video: "optional",
    last_frame: true,
    frames_exclusive: false,
    reference_images: 3,
    reference_videos: 0,
    seconds: [4, 6, 7, 8],
    default_seconds: 4,
    resolutions: ["720p", "1080p", "4K"],
    default_resolution: "720p",
    audio: true,
    default_audio: true,
    badges: ["TOP"],
    fallback: quote(1.6, "second", "720p", 4, "$0.40 por segundo com áudio"),
  }),
  videoModel({
    id: "runway-gen-4-5",
    label: "Runway Gen-4.5",
    badges: ["TOP"],
    slug: "runway-gen-4-5",
    remote: "runway:1@2",
    image: "optional",
    video: "no",
    last_frame: false,
    frames_exclusive: false,
    reference_images: 0,
    reference_videos: 0,
    seconds: [5, 8, 10],
    default_seconds: 5,
    aspects: RUNWAY_ASPECTS,
    default_aspect: "16:9",
    fallback: quote(0.6, "second", "720p", 5, "$0.12 por segundo"),
  }),
  videoModel({
    id: "muse-video-2",
    label: "Muse Video 2",
    slug: "meta-muse-video-2",
    remote: "meta:muse@video-2",
    image: "optional",
    video: "optional",
    last_frame: false,
    frames_exclusive: false,
    reference_images: 9,
    reference_videos: 3,
    seconds: [4, 5, 8, 10, 15, 20, 30],
    default_seconds: 5,
    badges: ["NEW"],
    fallback: quote(0.4, "second", "720p", 5, "$0.08 por segundo"),
  }),
  videoModel({
    id: "pixverse-7",
    label: "PixVerse 7",
    slug: "pixverse-v7",
    remote: "pixverse:pixverse@7",
    image: "optional",
    video: "optional",
    last_frame: false,
    frames_exclusive: false,
    reference_images: 9,
    reference_videos: 3,
    seconds: [3, 5, 8, 10, 15, 20, 30, 45, 60],
    default_seconds: 5,
    resolutions: ["480p", "720p", "1080p", "2K"],
    default_resolution: "720p",
    audio: true,
    default_audio: true,
    badges: ["NEW"],
    fallback: quote(0.35, "second", "720p", 5, "$0.07 por segundo"),
  }),
];

export type PlatformSettings = {
  providers: Record<ProviderId, boolean>;
  routes: Record<string, ProviderId>;
  prices: Record<string, PriceQuote>;
  checked_at: string | null;
};

export function defaultSettings(): PlatformSettings {
  const routes: Record<string, ProviderId> = {};
  const prices: Record<string, PriceQuote> = {};
  for (const model of RUNWARE_MODELS) {
    routes[model.id] = "runware";
    prices[priceKey("runware", model.id)] = model.fallback;
  }
  return {
    providers: { runware: true, pod: false },
    routes,
    prices,
    checked_at: null,
  };
}

export function priceKey(provider: ProviderId, modelId: string): string {
  return `${provider}:${modelId}`;
}

export function findRunwareModel(id: string): ModelOption | null {
  return RUNWARE_MODELS.find((model) => model.id === id) ?? null;
}

export function modelSettingsOf(model: ModelOption): ModelSettings {
  return {
    seconds: model.seconds,
    default_seconds: model.default_seconds,
    aspects: model.aspects,
    default_aspect: model.default_aspect,
    last_frame: model.last_frame,
    reference_images: model.reference_images || undefined,
    reference_videos: model.reference_videos || undefined,
    resolutions: model.resolutions,
    default_resolution: model.default_resolution,
    qualities: model.qualities,
    default_quality: model.default_quality,
    modes: model.modes,
    default_mode: model.default_mode,
    audio: model.audio,
    default_audio: model.default_audio,
    formats: model.formats,
    default_format: model.default_format,
    frames_exclusive: model.frames_exclusive,
    resolution_scale: RESOLUTION_FACTOR[model.id],
  };
}

export function specOf(model: ModelOption): CatalogItem {
  return {
    id: model.id,
    kind: model.kind,
    prompt: model.prompt,
    image: model.image,
    video: model.video,
    last_frame: model.last_frame,
  };
}

export function tokensForCost(costUsd: number, tokenUsd: number, markup = MARKUP): number {
  return Math.max(1, Math.ceil((costUsd * markup) / tokenUsd - 1e-9));
}

export function generationCost(model: ModelOption, price: PriceQuote, input: { seconds?: number | null; resolution?: string | null; audio?: boolean | null }): number {
  const resolution = input.resolution || price.resolution || model.default_resolution || "";
  const seconds = model.kind === "video" ? (input.seconds || model.default_seconds || price.seconds || 5) : 1;
  const baseSeconds = price.seconds || model.default_seconds || 5;
  let cost = price.cost_usd;
  if (price.unit === "second") {
    const perSecond = price.cost_usd / Math.max(1, baseSeconds);
    cost = perSecond * seconds;
  }
  if (resolution && price.resolution && resolution !== price.resolution) {
    cost *= resolutionFactor(model, price.resolution, resolution);
  }
  if (model.id === "veo-3-1" && input.audio === false) cost *= 0.5;
  return roundMoney(cost);
}

function resolutionFactor(model: ModelOption, from: string, to: string): number {
  const table = RESOLUTION_FACTOR[model.id];
  if (!table) return 1;
  const start = table[from] ?? 1;
  const end = table[to] ?? start;
  return end / start;
}

const RESOLUTION_FACTOR: Record<string, Record<string, number>> = {
  "seedance-2-6": { "720p": 0.25483, "1080p": 0.62726, "4k": 1.0193 },
  "seedance-2-6-flash": { "720p": 0.10237, "1080p": 0.20582 },
  "kling-4-5": { "480p": 0.066, "1080p": 0.246 },
  "kling-4-0": { "720p": 0.157, "1080p": 0.235, "4k": 0.549 },
  "minimax-h3-max": { "480p": 0.05, "768p": 0.08 },
  "flux-3-1-video": { "720p": 0.12, "1080p": 0.22, "2k": 0.28, "4k": 0.41 },
  "veo-3-1": { "720p": 0.4, "1080p": 0.4, "4K": 0.6 },
  "pixverse-7": { "480p": 0.035, "720p": 0.07, "1080p": 0.14, "2K": 0.26 },
  "flux-3-1-image": { "1K": 0.03, "1.5K": 0.042, "2K": 0.06, "2.5K": 0.13, "3.5K": 0.203, "4K": 0.28 },
  "nano-banana-3": { "1K": 0.0336, "2K": 0.0504, "4K": 0.1134, "8K": 0.3402 },
  "nano-banana-2-1": { "1K": 0.0336, "2K": 0.0504, "4K": 0.1134 },
  "seedream-5-5": { "1K": 0.02, "1.5K": 0.02, "2K": 0.035, "3K": 0.079 },
  "kling-image-4": { "1K": 0.063, "2K": 0.063, "4K": 0.094, "8K": 0.157 },
  "minimax-h3-image": { "1K": 0.0176, "2K": 0.03, "4K": 0.06 },
};

export function quoteFromPricing(model: ModelOption, pricing: PricingBlock | null, now = new Date()): PriceQuote {
  if (!pricing) return model.fallback;
  const saleOn = Boolean(pricing.sale?.endsAt && Date.parse(pricing.sale.endsAt) > now.getTime());
  const rates = pricing.rates || [];
  if (model.kind === "video") {
    const rate = pickRate(rates, model, saleOn, model.id === "veo-3-1");
    if (rate) {
      const seconds = model.default_seconds || 5;
      const amount = rate.amount;
      return {
        list_usd: roundMoney(rate.list * seconds),
        cost_usd: roundMoney(amount * seconds),
        unit: "second",
        resolution: model.default_resolution || "",
        seconds,
        display: rate.display,
      };
    }
  } else {
    const rate = pickRate(rates, model, saleOn, false);
    if (rate) {
      return {
        list_usd: roundMoney(rate.list),
        cost_usd: roundMoney(rate.amount),
        unit: "image",
        resolution: model.default_resolution || "",
        seconds: 1,
        display: rate.display,
      };
    }
  }
  const measured = pricing.measured?.find((item) => /1024/.test(item.configuration)) || pricing.measured?.[0];
  if (measured) {
    return { list_usd: measured.price, cost_usd: measured.price, unit: "image", resolution: model.default_resolution || "", seconds: 1, display: `$${measured.price} por imagem` };
  }
  const example = pricing.examples?.find((item) => /text-to-image|text-to-video/.test(item.configuration)) || pricing.examples?.[0];
  if (example) {
    const seconds = model.kind === "video" ? model.default_seconds || 5 : 1;
    return {
      list_usd: example.price,
      cost_usd: example.price,
      unit: model.kind === "video" ? "second" : "image",
      resolution: model.default_resolution || "",
      seconds,
      display: `$${example.price}`,
    };
  }
  return model.fallback;
}

function pickRate(rates: Rate[], model: ModelOption, saleOn: boolean, preferAudio: boolean): { amount: number; list: number; display: string } | null {
  const usable = rates.filter((rate) => rate.unit === "durationSecond" || rate.unit === "output");
  if (!usable.length) return null;
  const resolution = (model.default_resolution || "").toLowerCase();
  const quality = (model.default_quality || "").toLowerCase().replaceAll("_", " ");
  const mode = (model.default_mode || "").toLowerCase().replaceAll("_", " ");
  const scored = usable.map((rate) => {
    const label = (rate.label || "").toLowerCase();
    let score = 0;
    if (resolution && label.includes(resolution)) score += 4;
    if (quality && label.includes(quality)) score += 6;
    if (mode && label.includes(mode)) score += 3;
    if (preferAudio && label.includes("with audio")) score += 3;
    if (!preferAudio && label.includes("without audio")) score += 2;
    if (label.includes("text") || label.includes("no video") || label.includes("t2v") || !label) score += 1;
    if (label.includes("video input") || label.includes("video-to-video") || label.includes("reference")) score -= 2;
    return { rate, score };
  }).sort((a, b) => b.score - a.score);
  const chosen = scored[0]?.rate;
  if (!chosen) return null;
  const list = chosen.amount;
  const amount = saleOn && typeof chosen.saleAmount === "number" ? chosen.saleAmount : chosen.amount;
  return { amount, list, display: `$${amount}` };
}

export function roundMoney(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

const LISTED_IMAGE_SIZES: Record<string, Record<string, Record<string, [number, number]>>> = {
  "nano-banana-3": {
    "1k": { "1:1": [1024, 1024], "16:9": [1344, 756], "9:16": [756, 1344], "4:3": [1152, 864], "3:4": [864, 1152], "21:9": [1493, 640] },
    "2k": { "1:1": [2048, 2048], "16:9": [2720, 1530], "9:16": [1530, 2720], "4:3": [2336, 1752], "3:4": [1752, 2336], "21:9": [3061, 1312] },
    "4k": { "1:1": [4096, 4096], "16:9": [5440, 3060], "9:16": [3060, 5440], "4:3": [4672, 3504], "3:4": [3504, 4672], "21:9": [6122, 2624] },
    "8k": { "1:1": [8192, 8192], "16:9": [10880, 6120], "9:16": [6120, 10880], "4:3": [9344, 7008], "3:4": [7008, 9344], "21:9": [12244, 5248] },
  },
  "nano-banana-2-1": {
    "1k": { "1:1": [1024, 1024], "16:9": [1376, 768], "9:16": [768, 1376], "4:3": [1200, 896], "3:4": [896, 1200], "21:9": [1584, 672] },
    "2k": { "1:1": [2048, 2048], "16:9": [2752, 1536], "9:16": [1536, 2752], "4:3": [2400, 1792], "3:4": [1792, 2400], "21:9": [3168, 1344] },
    "4k": { "1:1": [4096, 4096], "16:9": [5504, 3072], "9:16": [3072, 5504], "4:3": [4800, 3584], "3:4": [3584, 4800], "21:9": [6336, 2688] },
  },
  "kling-image-4": {
    "1k": { "1:1": [1024, 1024], "16:9": [1360, 768], "9:16": [768, 1360], "4:3": [1168, 880], "3:4": [880, 1168], "21:9": [1568, 663] },
    "2k": { "1:1": [2048, 2048], "16:9": [2720, 1536], "9:16": [1536, 2720], "4:3": [2336, 1760], "3:4": [1760, 2336], "21:9": [3136, 1326] },
    "4k": { "1:1": [4096, 4096], "16:9": [5440, 3072], "9:16": [3072, 5440], "4:3": [4672, 3520], "3:4": [3520, 4672], "21:9": [6272, 2651] },
    "8k": { "1:1": [8192, 8192], "16:9": [10880, 6144], "9:16": [6144, 10880], "4:3": [9344, 7040], "3:4": [7040, 9344], "21:9": [12544, 5302] },
  },
};

function evenSize(value: number): number {
  return Math.max(16, Math.round(value / 16) * 16);
}

function imageFrame(aspect: string, resolution: string | null | undefined, modelId?: string): { width: number; height: number } {
  const tier = (resolution || "1K").toLowerCase();
  const listed = modelId ? LISTED_IMAGE_SIZES[modelId]?.[tier]?.[aspect] : undefined;
  if (listed) return { width: listed[0], height: listed[1] };
  const megapixels: Record<string, number> = { "1k": 1, "1.5k": 2, "2k": 4, "2.5k": 8, "3k": 9, "3.5k": 12, "4k": 16, "8k": 64 };
  const area = (megapixels[tier] || 1) * 1_000_000;
  const [rawW, rawH] = aspect.split(":").map((part) => Number(part));
  const ratio = rawW > 0 && rawH > 0 ? rawW / rawH : 1;
  return { width: evenSize(Math.sqrt(area * ratio)), height: evenSize(Math.sqrt(area / ratio)) };
}

export function frameSize(aspect: string | null | undefined, resolution: string | null | undefined, modelId?: string): { width: number; height: number } {
  const model = modelId ? findRunwareModel(modelId) : null;
  const ratio = aspect || (model?.kind === "image" ? "1:1" : "16:9");
  if (modelId === "runway-gen-4-5") {
    const runway: Record<string, [number, number]> = { "16:9": [1280, 720], "9:16": [720, 1280], "1:1": [960, 960], "4:3": [1104, 832], "3:4": [832, 1104] };
    const pair = runway[ratio] || runway["16:9"];
    return { width: pair[0], height: pair[1] };
  }
  if (modelId === "muse-video-2") {
    const muse: Record<string, [number, number]> = { "16:9": [1280, 720], "9:16": [720, 1280], "1:1": [720, 720], "4:3": [960, 720], "3:4": [720, 960], "21:9": [1680, 720] };
    const pair = muse[ratio] || muse["16:9"];
    return { width: pair[0], height: pair[1] };
  }
  if (model?.kind === "image") return imageFrame(ratio, resolution || model.default_resolution, modelId);
  const tier = (resolution || "720p").toLowerCase();
  const table: Record<string, Record<string, [number, number]>> = {
    "480p": { "16:9": [848, 480], "9:16": [480, 848], "1:1": [640, 640], "4:3": [720, 544], "3:4": [544, 720], "21:9": [976, 416] },
    "720p": { "16:9": [1280, 720], "9:16": [720, 1280], "1:1": [960, 960], "4:3": [960, 720], "3:4": [720, 960], "21:9": [1680, 720] },
    "768p": { "16:9": [1344, 768], "9:16": [768, 1344], "1:1": [768, 768], "4:3": [1024, 768], "3:4": [768, 1024], "21:9": [1792, 768] },
    "1080p": { "16:9": [1920, 1080], "9:16": [1080, 1920], "1:1": [1080, 1080], "4:3": [1440, 1080], "3:4": [1080, 1440], "21:9": [2520, 1080] },
    "2k": { "16:9": [2560, 1440], "9:16": [1440, 2560], "1:1": [1440, 1440], "4:3": [1920, 1440], "3:4": [1440, 1920], "21:9": [3360, 1440] },
    "4k": { "16:9": [3840, 2160], "9:16": [2160, 3840], "1:1": [2160, 2160], "4:3": [2880, 2160], "3:4": [2160, 2880], "21:9": [5040, 2160] },
  };
  const pair = (table[tier] || table["720p"])[ratio] || [1280, 720];
  return { width: pair[0], height: pair[1] };
}
