export function parseEuroCents(value: unknown): number | null {
  const raw = String(value ?? "").trim().replace(",", ".");
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) return null;
  const [euros, decimals = ""] = raw.split(".");
  const cents = Number(euros) * 100 + Number(decimals.padEnd(2, "0"));
  return Number.isSafeInteger(cents) ? cents : null;
}

export function formatEuroCents(cents: number) {
  return new Intl.NumberFormat("en-IE", { style: "currency", currency: "EUR" }).format(cents / 100);
}

export function cashDiscrepancyCents(expectedBeforeCents: number, withdrawalCents: number, physicalRemainderCents: number) {
  return physicalRemainderCents - (expectedBeforeCents - withdrawalCents);
}

export const CASH_DENOMINATIONS = [200, 100, 50, 20, 10, 5] as const;
export type CashDenomination = typeof CASH_DENOMINATIONS[number];
export type CashDenominationCounts = Record<`${CashDenomination}`, number>;

export function emptyCashDenominationCounts(): CashDenominationCounts {
  return { "200": 0, "100": 0, "50": 0, "20": 0, "10": 0, "5": 0 };
}

export function parseCashDenominationCounts(value: unknown): CashDenominationCounts | null {
  const record = value && typeof value === "object" ? value as Record<string, unknown> : null;
  if (!record || Object.keys(record).length !== CASH_DENOMINATIONS.length) return null;
  const counts = emptyCashDenominationCounts();
  for (const denomination of CASH_DENOMINATIONS) {
    const count = Number(record[String(denomination)]);
    if (!Number.isSafeInteger(count) || count < 0) return null;
    counts[String(denomination) as `${CashDenomination}`] = count;
  }
  return counts;
}

export function cashDenominationTotalCents(counts: CashDenominationCounts) {
  return CASH_DENOMINATIONS.reduce((total, denomination) => total + denomination * counts[String(denomination) as `${CashDenomination}`], 0);
}
