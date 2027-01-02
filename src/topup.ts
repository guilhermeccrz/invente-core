import { CREDIT_USD } from "./plans.js";

/** Pacote avulso mínimo. */
export const TOPUP_MIN_USD = 20;

/** Assinatura entrega 100 créditos por dólar. O pacote avulso fica abaixo disso. */
export const SUBSCRIPTION_CREDITS_PER_USD = 100;
export const TOPUP_CREDITS_PER_USD = 80;

/** Margem média alvo depois de custo de geração. */
export const TARGET_MARKUP = 2.5;

/** Cartão internacional no Stripe Brasil: 3,99% + 2% + R$ 0,39. */
export const STRIPE_PCT = 0.0599;
export const STRIPE_FIXED_BRL = 0.39;
/** Conversão USD→BRL no payout. */
export const FX_FEE = 0.02;
/** Carga PJ conservadora: imposto sobre a receita + encargos. */
export const PJ_TAX = 0.15;
export const FALLBACK_USD_BRL = 5.72;

export const TOPUP_PACKS = [
  { id: "p20", usd: 20 },
  { id: "p50", usd: 50 },
  { id: "p100", usd: 100 },
] as const;

export type TopupPackId = (typeof TOPUP_PACKS)[number]["id"];

export type TopupQuote = {
  id: TopupPackId;
  usd: number;
  brl: number;
  usd_brl: number;
  credits: number;
  credit_usd: number;
  subscription_credits: number;
  markup: number;
  net_usd: number;
};

let cachedFx: { rate: number; at: number } | null = null;
const FX_TTL_MS = 15 * 60 * 1000;

export function findPack(id: string) {
  return TOPUP_PACKS.find((pack) => pack.id === id) ?? null;
}

export function quotePack(id: TopupPackId, usdBrl: number): TopupQuote {
  const pack = findPack(id);
  if (!pack) throw new Error("pacote_invalido");
  const fx = usdBrl > 0 ? usdBrl : FALLBACK_USD_BRL;
  const stripeFixedUsd = STRIPE_FIXED_BRL / fx;
  const net = pack.usd * (1 - STRIPE_PCT - FX_FEE - PJ_TAX) - stripeFixedUsd;
  const safeNet = Math.max(0, net);
  const marginCredits = Math.floor(safeNet / CREDIT_USD);
  const premiumCredits = pack.usd * TOPUP_CREDITS_PER_USD;
  const credits = Math.max(1, Math.min(marginCredits, premiumCredits));
  return {
    id: pack.id,
    usd: pack.usd,
    brl: Math.round(pack.usd * fx * 100) / 100,
    usd_brl: Math.round(fx * 10000) / 10000,
    credits,
    credit_usd: Math.round((pack.usd / credits) * 10000) / 10000,
    subscription_credits: pack.usd * SUBSCRIPTION_CREDITS_PER_USD,
    markup: TARGET_MARKUP,
    net_usd: Math.round(safeNet * 100) / 100,
  };
}

export async function listPackQuotes(): Promise<{ usd_brl: number; min_usd: number; packs: TopupQuote[] }> {
  const usd_brl = await usdBrlRate();
  return {
    usd_brl: Math.round(usd_brl * 10000) / 10000,
    min_usd: TOPUP_MIN_USD,
    packs: TOPUP_PACKS.map((pack) => quotePack(pack.id, usd_brl)),
  };
}

export async function usdBrlRate(now = Date.now()): Promise<number> {
  if (cachedFx && now - cachedFx.at < FX_TTL_MS) return cachedFx.rate;
  try {
    const response = await fetch("https://open.er-api.com/v6/latest/USD");
    const body = await response.json() as { rates?: { BRL?: number } };
    const rate = Number(body.rates?.BRL);
    if (response.ok && rate > 0) {
      cachedFx = { rate, at: now };
      return rate;
    }
  } catch {
    // A cotação cai no último valor conhecido ou no fallback.
  }
  return cachedFx?.rate || FALLBACK_USD_BRL;
}

export function resetFxCache(): void {
  cachedFx = null;
}
