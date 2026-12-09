// Deterministic formatting helpers shared by the charter, the readout, and the live page.

export function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Group digits with commas, without locale lookups. */
export function groupDigits(n: number): string {
  const neg = n < 0;
  const s = Math.round(Math.abs(n)).toString();
  const out = s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return neg ? `-${out}` : out;
}

export function pct(x: number, digits = 1): string {
  return `${(100 * x).toFixed(digits)}%`;
}

export function signedPct(x: number, digits = 0): string {
  const v = (100 * x).toFixed(digits);
  return x >= 0 ? `+${v}%` : `${v}%`;
}

/**
 * A null-effect lift in the unit its producer states: a relative lift prints as a percent
 * (0.33 is +33%), an absolute win-rate difference as percentage points (0.03 is +3.0 pp).
 */
export function fmtLift(x: number, unit: 'relative' | 'absolute', digits = 1): string {
  if (unit === 'relative') return signedPct(x, digits);
  const v = (100 * x).toFixed(digits);
  return `${x >= 0 ? '+' : ''}${v} pp`;
}

export function money(x: number, currency: string): string {
  return `${currency} ${groupDigits(x)}`;
}

export function num(x: number, digits = 2): string {
  return x.toFixed(digits);
}

export function mdeText(mde: number | null, cap: number): string {
  if (mde === null) return `not detectable (above ${signedPct(cap)})`;
  return signedPct(mde);
}
