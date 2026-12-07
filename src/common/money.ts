// Amounts travel as decimal strings ("10.50") and are compared as integer
// cents (bigint), so no value ever passes through a binary float.

const INPUT_PATTERN = /^(\d{1,16})(?:\.(\d{1,2}))?$/;
const CANONICAL_PATTERN = /^(-?)(\d+)\.(\d{2})$/;

export class MoneyFormatError extends Error {}

/**
 * Parses a client-supplied amount: non-negative, at most 16 integer digits
 * (NUMERIC(18, 2)) and at most two fraction digits. Returns it in canonical
 * form with exactly two fraction digits: "7" -> "7.00", "0.5" -> "0.50".
 */
export function parseMoneyInput(value: string): string {
  const match = INPUT_PATTERN.exec(value);
  if (!match) {
    throw new MoneyFormatError(
      `Invalid amount "${value}": expected a decimal string with at most two fraction digits, e.g. "10.50"`,
    );
  }
  const [, units, fraction = ''] = match;
  return formatCents(BigInt(units) * 100n + BigInt(fraction.padEnd(2, '0')));
}

/** Converts a canonical amount ("-19.89", as Postgres prints NUMERIC(_, 2)) to cents. */
export function toCents(value: string): bigint {
  const match = CANONICAL_PATTERN.exec(value);
  if (!match) {
    throw new MoneyFormatError(`Not a canonical amount: "${value}"`);
  }
  const [, sign, units, fraction] = match;
  const cents = BigInt(units) * 100n + BigInt(fraction);
  return sign === '-' ? -cents : cents;
}

export function formatCents(cents: bigint): string {
  const sign = cents < 0n ? '-' : '';
  const abs = cents < 0n ? -cents : cents;
  return `${sign}${abs / 100n}.${(abs % 100n).toString().padStart(2, '0')}`;
}

export function isCanonicalMoney(value: string): boolean {
  return CANONICAL_PATTERN.test(value);
}
