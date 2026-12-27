// Single source for the premium plans. The pricing modal renders these, the
// QRIS API route maps a plan id to the Mayar payment amount, and the premium
// access rules below decide which provinces a free account may study.
export type PremiumPlanId = 'monthly' | 'quarterly' | 'lifetime'

export type PremiumPlan = {
  id: PremiumPlanId
  name: string
  price: string
  per: string
  note: string
  badge: string | null
  amount: number
  /** Days added to the subscription; null means lifetime access. */
  durationDays: number | null
}

export const premiumPlans: PremiumPlan[] = [
  {
    id: 'monthly',
    name: 'Bulanan',
    price: 'Rp19.000',
    per: '/bulan',
    note: 'Akses penuh selama satu bulan',
    badge: null,
    amount: 19000,
    durationDays: 31,
  },
  {
    id: 'quarterly',
    name: '3 Bulan',
    price: 'Rp59.000',
    per: '/3 bulan',
    note: 'Akses penuh selama tiga bulan',
    badge: null,
    amount: 59000,
    durationDays: 93,
  },
  {
    id: 'lifetime',
    name: 'Lifetime',
    price: 'Rp99.000',
    per: '',
    note: 'Sekali bayar, akses penuh selamanya',
    badge: 'Paling hemat',
    amount: 99000,
    durationDays: null,
  },
]

/**
 * Free accounts may only study these provinces. Everything else on the map is
 * a Premium province, so keep this list and the CMS slugs in sync.
 */
export const FREE_PROVINCE_IDS = ['jatim', 'bali', 'sumbar'] as const

const FREE_PROVINCE_ACCESS: Record<(typeof FREE_PROVINCE_IDS)[number], true> = {
  jatim: true,
  bali: true,
  sumbar: true,
}

export function isProvinceUnlocked(provinceId: string, isPremium: boolean): boolean {
  return isPremium || FREE_PROVINCE_ACCESS[provinceId as (typeof FREE_PROVINCE_IDS)[number]] === true
}

/** `premiumUntil` is an ISO date; the lifetime sentinel is far in the future. */
export function isPremiumActive(premiumUntil?: string | null, now = Date.now()): boolean {
  if (!premiumUntil) return false
  const expiresAt = Date.parse(premiumUntil)
  return Number.isFinite(expiresAt) && expiresAt > now
}

const LIFETIME_UNTIL = '9999-12-31T00:00:00.000Z'

/**
 * Extends an existing subscription instead of resetting it, so renewing early
 * never burns the remaining days.
 */
export function premiumUntilAfter(
  planId: PremiumPlanId,
  currentUntil?: string | null,
  now = Date.now(),
): string {
  const plan = premiumPlans.find((candidate) => candidate.id === planId)
  if (!plan || plan.durationDays === null) return LIFETIME_UNTIL

  const current = currentUntil ? Date.parse(currentUntil) : Number.NaN
  const base = Number.isFinite(current) && current > now ? current : now
  return new Date(base + plan.durationDays * 24 * 60 * 60 * 1000).toISOString()
}
