// Design recommender: account-level randomization within seller, seller clusters, or a
// stepped rollout, each with its power cost, its holdout cost, and its spillover exposure.

import type { CharterInput, DesignId } from './schema.ts';
import { DESIGN_IDS } from './schema.ts';

export const DESIGN_NAMES: Record<DesignId, string> = {
  within_seller: 'Account randomization within seller',
  seller_cluster: 'Seller clusters',
  stepped: 'Stepped rollout across sellers',
};

export interface DesignFacts {
  id: DesignId;
  name: string;
  howItWorks: string;
  everySellerEquipped: boolean;
  /** Share of account-days inside the window without the tool. */
  untreatedShare: number;
  controlGetsTool: string;
  withinSellerSpillover: 'full' | 'none';
}

export function designFacts(input: CharterInput): DesignFacts[] {
  const P = input.design.stepped_periods;
  const periodDays = Math.round(input.proof.window_days / P);
  // Groups 0..P start at period g; untreated periods per group = min(g, P).
  let untreated = 0;
  for (let g = 0; g <= P; g++) untreated += Math.min(g, P);
  const steppedShare = untreated / ((P + 1) * P);
  const afterWindowMonth = Math.ceil(input.proof.window_days / 30) + 1;
  return [
    {
      id: 'within_seller',
      name: DESIGN_NAMES.within_seller,
      howItWorks:
        'Every seller keeps the tool on half of their accounts, chosen at random within the seller.',
      everySellerEquipped: true,
      untreatedShare: 0.5,
      controlGetsTool: 'after the readout',
      withinSellerSpillover: 'full',
    },
    {
      id: 'seller_cluster',
      name: DESIGN_NAMES.seller_cluster,
      howItWorks: 'Half of the sellers, chosen at random, get the tool on all of their accounts.',
      everySellerEquipped: false,
      untreatedShare: 0.5,
      controlGetsTool: 'after the readout',
      withinSellerSpillover: 'none',
    },
    {
      id: 'stepped',
      name: DESIGN_NAMES.stepped,
      howItWorks: `Sellers are split at random into ${P + 1} equal groups. A new group gets the tool every ${periodDays} days; the last group starts in month ${afterWindowMonth}, after the readout.`,
      everySellerEquipped: false,
      untreatedShare: steppedShare,
      controlGetsTool: `month ${afterWindowMonth}`,
      withinSellerSpillover: 'none',
    },
  ];
}

export const SPILLOVER_NOTES = {
  towardZero:
    'Shared knowledge: sellers reuse what the tool showed them on treated accounts when they work their control accounts, and peers pass it on. Control accounts improve too, so the measured lift is biased toward zero.',
  upward:
    'Shifted attention: sellers spend more time on treated accounts because the tool makes them easier to work, and less on control accounts. Control accounts get worse, so the measured lift is biased upward.',
  diagnostic:
    'Diagnostic: compare control-account activity during the window with the same accounts in the same weeks one year earlier, so the season and quarter ends match. A rise points to shared knowledge; a fall points to shifted attention. It is a validity flag on the measurement, not a commercial result.',
  byDesign: {
    within_seller:
      'Both biases act at full strength, because the same seller works both arms. The diagnostic is mandatory.',
    seller_cluster:
      'Shifted attention cannot cross arms, because each seller has one arm. Shared knowledge between sellers remains and biases toward zero.',
    stepped:
      'As for seller clusters inside each period. Later groups also see the tool used by earlier groups, which biases toward zero.',
  } as Record<DesignId, string>,
};

export interface DesignRow {
  facts: DesignFacts;
  primaryMde: number | null;
  detectable: boolean;
  allowed: boolean;
  excludedBecause: string | null;
}

export interface Recommendation {
  recommended: DesignId;
  chosen: DesignId;
  rows: DesignRow[];
  reasons: string[];
  anyDetectable: boolean;
}

const pct0 = (x: number): string => `${Math.round(100 * x)}%`;

/** Rule-based recommendation. The rules are printed in the charter annex. */
export function recommendDesign(
  input: CharterInput,
  primaryMde: Record<DesignId, number | null>,
  primaryLift: number,
): Recommendation {
  const facts = designFacts(input);
  const rows: DesignRow[] = facts.map((f) => {
    const m = primaryMde[f.id];
    const allowed = input.design.seller_holdout_acceptable || f.everySellerEquipped;
    return {
      facts: f,
      primaryMde: m,
      detectable: m !== null && m <= primaryLift,
      allowed,
      excludedBecause: allowed
        ? null
        : 'leaves some sellers without the tool, which the inputs rule out (design.seller_holdout_acceptable is false)',
    };
  });
  const allowed = rows.filter((r) => r.allowed);
  const byMde = (a: DesignRow, b: DesignRow): number =>
    (a.primaryMde ?? Infinity) - (b.primaryMde ?? Infinity);
  const reasons: string[] = [];
  let pick: DesignRow | undefined;
  const clusterDetectable = allowed
    .filter((r) => r.facts.withinSellerSpillover === 'none' && r.detectable)
    .sort(byMde);
  const within = allowed.find((r) => r.facts.id === 'within_seller');
  if (input.design.spillover_risk === 'high' && clusterDetectable.length > 0) {
    pick = clusterDetectable[0];
    reasons.push(
      'Spillover risk is rated high, and a design without within-seller spillover has an MDE at or below the hypothesized lift.',
    );
  } else if (within && within.detectable) {
    pick = within;
    reasons.push(
      'Randomizing within seller has an MDE at or below the hypothesized lift and keeps every seller equipped.',
    );
    if (input.design.spillover_risk !== 'low')
      reasons.push('Spillover is watched through the control-drift validity flag (K3).');
  } else {
    const det = allowed.filter((r) => r.detectable).sort(byMde);
    if (det.length > 0) {
      pick = det[0];
      reasons.push(
        'This is the allowed design with the smallest MDE among those at or below the hypothesized lift.',
      );
    } else {
      pick = [...allowed].sort(byMde)[0] ?? rows[0];
      reasons.push(
        `No allowed design has an MDE at or below the hypothesized +${pct0(primaryLift)} lift on the primary metric by the readout. This design has the smallest MDE; a result is detectable only if the true lift is at least that MDE. Read the leading rungs, and label revenue as projected.`,
      );
    }
  }
  for (const r of rows) {
    if (!r.allowed) reasons.push(`${r.facts.name} excluded: ${r.excludedBecause}.`);
  }
  const recommended = pick!.facts.id;
  const chosen = input.design.choice === 'auto' ? recommended : input.design.choice;
  if (chosen !== recommended)
    reasons.push(
      `The charter uses ${DESIGN_NAMES[chosen]} as set in the inputs (the rules recommend ${DESIGN_NAMES[recommended]}).`,
    );
  return {
    recommended,
    chosen,
    rows,
    reasons,
    anyDetectable: rows.some((r) => r.allowed && r.detectable),
  };
}

export interface SpilloverReading {
  change: number;
  flagged: boolean;
  reading: string;
}

/** The control-drift diagnostic used by the K3 validity flag and the readout. */
export function spilloverDiagnostic(
  controlPre: number,
  controlDuring: number,
  threshold: number,
): SpilloverReading {
  const change = controlPre > 0 ? controlDuring / controlPre - 1 : 0;
  const flagged = Math.abs(change) > threshold;
  let reading =
    'Control activity is within the tolerance of its seasonal baseline (the same weeks one year earlier).';
  if (flagged && change > 0)
    reading = 'Control activity rose: consistent with shared knowledge (lift biased toward zero).';
  if (flagged && change < 0)
    reading = 'Control activity fell: consistent with shifted attention (lift biased upward).';
  return { change, flagged, reading };
}

export { DESIGN_IDS };
