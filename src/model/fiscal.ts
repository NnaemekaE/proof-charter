// Fiscal-calendar check: does the proof window straddle the customer's quarter-end, where
// pull-forward distorts stage movement?

export interface FiscalCheck {
  day0: string;
  lastDay: string;
  quarterEnds: { date: string; day: number }[];
  /** Window days that fall inside a pull-forward zone (the last N days before a quarter end). */
  pullForwardDays: number;
  straddles: boolean;
  /** The first later start date that keeps every quarter end out of the window. */
  suggestedDay0: string | null;
  /** Window days still inside a pull-forward zone if the proof starts on suggestedDay0. */
  suggestedPullForwardDays: number | null;
  notes: string[];
}

const MS_PER_DAY = 86400000;

export function parseDate(s: string): number {
  return Date.parse(`${s}T00:00:00Z`);
}

export function formatDate(t: number): string {
  return new Date(t).toISOString().slice(0, 10);
}

export function addDays(s: string, days: number): string {
  return formatDate(parseDate(s) + days * MS_PER_DAY);
}

/** Last calendar day of each fiscal quarter that falls in [from, to] (inclusive). */
export function quarterEndsBetween(fyStartMonth: number, from: string, to: string): string[] {
  const out: string[] = [];
  const a = parseDate(from);
  const b = parseDate(to);
  const startYear = new Date(a).getUTCFullYear() - 1;
  const endYear = new Date(b).getUTCFullYear() + 1;
  for (let y = startYear; y <= endYear; y++) {
    for (let q = 0; q < 4; q++) {
      // Quarter q of a fiscal year starting in month m ends at the end of month m + 3q + 2.
      const monthIndex = fyStartMonth - 1 + 3 * q + 2; // 0-based, may exceed 11
      const lastDay = Date.UTC(y, monthIndex + 1, 0);
      if (lastDay >= a && lastDay <= b) out.push(formatDate(lastDay));
    }
  }
  return [...new Set(out)].sort();
}

function evaluate(
  fyStartMonth: number,
  day0: string,
  windowDays: number,
  pullForward: number,
): { quarterEnds: { date: string; day: number }[]; pf: number; lastDay: string } {
  const lastDay = addDays(day0, windowDays - 1);
  const ends = quarterEndsBetween(fyStartMonth, day0, addDays(lastDay, pullForward));
  const quarterEnds = ends
    .filter((e) => parseDate(e) <= parseDate(lastDay))
    .map((date) => ({
      date,
      day: Math.round((parseDate(date) - parseDate(day0)) / MS_PER_DAY) + 1,
    }));
  // Count window days inside [qe - pullForward + 1, qe] for any quarter end qe.
  let pf = 0;
  const d0 = parseDate(day0);
  for (let d = 0; d < windowDays; d++) {
    const t = d0 + d * MS_PER_DAY;
    if (
      ends.some((e) => {
        const qe = parseDate(e);
        return t <= qe && t > qe - pullForward * MS_PER_DAY;
      })
    )
      pf++;
  }
  return { quarterEnds, pf, lastDay };
}

export function fiscalCheck(
  fyStartMonth: number,
  day0: string,
  windowDays: number,
  pullForward: number,
): FiscalCheck {
  const now = evaluate(fyStartMonth, day0, windowDays, pullForward);
  // A quarter end on the last day of the window is not a straddle; anything before it is.
  const straddles = now.quarterEnds.some((q) => q.day < windowDays);
  let suggestedDay0: string | null = null;
  let suggestedPullForwardDays: number | null = null;
  if (straddles) {
    for (let k = 1; k <= 120; k++) {
      const cand = addDays(day0, k);
      const e = evaluate(fyStartMonth, cand, windowDays, pullForward);
      if (!e.quarterEnds.some((q) => q.day < windowDays)) {
        suggestedDay0 = cand;
        suggestedPullForwardDays = e.pf;
        break;
      }
    }
  }
  const notes: string[] = [];
  if (straddles) {
    const q = now.quarterEnds.filter((x) => x.day < windowDays);
    notes.push(
      `The window straddles ${q.length === 1 ? 'a quarter end' : `${q.length} quarter ends`} (${q
        .map((x) => `${x.date}, day ${x.day}`)
        .join(
          '; ',
        )}). Stage movement before a quarter end is inflated by pull-forward and depressed after it.`,
    );
    if (suggestedDay0)
      notes.push(
        suggestedPullForwardDays
          ? `Starting on ${suggestedDay0} keeps every quarter end out of the window, but ${suggestedPullForwardDays} of ${windowDays} window days still sit in the ${pullForward}-day pull-forward zone before the next quarter end. A ${windowDays}-day window cannot avoid both inside a quarter of about 91 days; randomization shares the zone across arms.`
          : `Starting on ${suggestedDay0} keeps every quarter end, and every pull-forward day, out of the window.`,
      );
  } else {
    notes.push('No quarter end falls strictly inside the window.');
  }
  if (now.pf > 0)
    notes.push(
      `${now.pf} of ${windowDays} window days sit in a ${pullForward}-day pull-forward zone. Randomization shares the zone across arms; a comparison against a pre-period does not, so stage-movement rungs are read against the control arm only.`,
    );
  return {
    day0,
    lastDay: now.lastDay,
    quarterEnds: now.quarterEnds,
    pullForwardDays: now.pf,
    straddles,
    suggestedDay0,
    suggestedPullForwardDays,
    notes,
  };
}
