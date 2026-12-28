import type { User } from "./store.js";

export const CREDIT_USD = 0.01;

export type PlanId = "standard" | "plus" | "pro";
export type PlanInterval = "month" | "year";

export type Plan = {
  id: PlanId;
  label: string;
  monthly_usd: number;
  annual_usd: number;
  credits: number;
};

export const PLANS: Plan[] = [
  { id: "standard", label: "Standard", monthly_usd: 19, annual_usd: 228, credits: 1900 },
  { id: "plus", label: "Plus", monthly_usd: 49, annual_usd: 588, credits: 4900 },
  { id: "pro", label: "Pro", monthly_usd: 99, annual_usd: 1188, credits: 9900 },
];

export function findPlan(id: string): Plan | null {
  return PLANS.find((plan) => plan.id === id) ?? null;
}

export function addMonth(iso: string): string {
  const date = new Date(iso);
  const day = date.getUTCDate();
  date.setUTCMonth(date.getUTCMonth() + 1);
  if (date.getUTCDate() < day) date.setUTCDate(0);
  return date.toISOString();
}

export function migrateCredits(user: User): boolean {
  if (user.credit_unit === "usd_cent") return false;
  user.token_balance = Math.floor((user.token_balance ?? 0) / 10);
  user.cycle_credits = Math.floor((user.cycle_credits ?? 0) / 10);
  user.credit_unit = "usd_cent";
  return true;
}

export function expireCycle(user: User): number {
  const leftover = Math.max(0, user.cycle_credits ?? 0);
  if (leftover <= 0) {
    user.cycle_credits = 0;
    return 0;
  }
  const balance = user.token_balance ?? 0;
  const drop = Math.min(leftover, balance);
  user.token_balance = balance - drop;
  user.cycle_credits = 0;
  return drop;
}

export function grantCycle(user: User, credits: number, endsAt: string): void {
  expireCycle(user);
  user.cycle_credits = credits;
  user.token_balance = (user.token_balance ?? 0) + credits;
  user.cycle_ends_at = endsAt;
}

export function settlePlan(user: User, now: Date): boolean {
  let changed = migrateCredits(user);
  const stamp = now.toISOString();
  if (user.plan_status === "active" && user.plan_interval === "year" && (user.drips_left ?? 0) > 0 && user.next_drip_at && user.next_drip_at <= stamp) {
    const plan = user.plan ? findPlan(user.plan) : null;
    if (plan) {
      const ends = addMonth(user.next_drip_at);
      grantCycle(user, plan.credits, ends);
      user.drips_left = (user.drips_left ?? 1) - 1;
      user.next_drip_at = (user.drips_left ?? 0) > 0 ? ends : null;
      changed = true;
    }
  }
  if (user.cycle_ends_at && user.cycle_ends_at <= stamp && (user.cycle_credits ?? 0) > 0) {
    const paidThrough = user.plan_status === "active" && user.plan_interval === "month" && user.cycle_ends_at > stamp;
    if (!paidThrough) {
      expireCycle(user);
      changed = true;
    }
  }
  return changed;
}
