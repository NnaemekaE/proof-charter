import { describe, expect, it } from 'vitest';
import {
  SPILLOVER_NOTES,
  designFacts,
  recommendDesign,
  spilloverDiagnostic,
} from '../src/model/design.ts';
import { scenario } from './helpers.ts';

describe('design facts', () => {
  it('keeps every seller equipped only in the within-seller design', () => {
    const { input } = scenario('SYNTHETIC_enterprise');
    const f = designFacts(input);
    expect(f.map((d) => d.id)).toEqual(['within_seller', 'seller_cluster', 'stepped']);
    expect(f.find((d) => d.id === 'within_seller')!.everySellerEquipped).toBe(true);
    expect(f.filter((d) => d.everySellerEquipped)).toHaveLength(1);
  });
  it('gives the stepped rollout half of the account-days without the tool, tool in month 4', () => {
    const { input } = scenario('SYNTHETIC_enterprise');
    const stepped = designFacts(input).find((d) => d.id === 'stepped')!;
    expect(stepped.untreatedShare).toBeCloseTo(0.5, 12);
    expect(stepped.controlGetsTool).toBe('month 4');
  });
});

describe('spillover notes', () => {
  it('names both directions and the diagnostic', () => {
    expect(SPILLOVER_NOTES.towardZero).toMatch(/toward zero/);
    expect(SPILLOVER_NOTES.upward).toMatch(/upward/);
    expect(SPILLOVER_NOTES.diagnostic).toMatch(/same weeks one year earlier/);
    expect(SPILLOVER_NOTES.diagnostic).toMatch(/validity flag/);
  });
  it('reads the diagnostic both ways', () => {
    expect(spilloverDiagnostic(1, 1.3, 0.2).reading).toMatch(/shared knowledge/);
    expect(spilloverDiagnostic(1, 0.7, 0.2).reading).toMatch(/shifted attention/);
    expect(spilloverDiagnostic(1, 1.1, 0.2).flagged).toBe(false);
  });
});

describe('recommender rules', () => {
  const { input } = scenario('SYNTHETIC_enterprise');
  it('prefers within-seller randomization when it detects the lift', () => {
    const r = recommendDesign(
      input,
      { within_seller: 0.2, seller_cluster: 0.5, stepped: 0.45 },
      0.3,
    );
    expect(r.recommended).toBe('within_seller');
    expect(r.anyDetectable).toBe(true);
  });
  it('switches to a cluster design when spillover risk is high and a cluster design detects', () => {
    const high = { ...input, design: { ...input.design, spillover_risk: 'high' as const } };
    const r = recommendDesign(
      high,
      { within_seller: 0.2, seller_cluster: 0.28, stepped: 0.25 },
      0.3,
    );
    expect(r.recommended).toBe('stepped');
  });
  it('says plainly when nothing is detectable', () => {
    const r = recommendDesign(
      input,
      { within_seller: 0.4, seller_cluster: null, stepped: 0.9 },
      0.3,
    );
    expect(r.recommended).toBe('within_seller');
    expect(r.anyDetectable).toBe(false);
    expect(r.reasons.join(' ')).toMatch(/projected/);
  });
  it('excludes designs that leave sellers without the tool when the inputs rule that out', () => {
    const strict = {
      ...input,
      design: {
        ...input.design,
        seller_holdout_acceptable: false,
        spillover_risk: 'high' as const,
      },
    };
    const r = recommendDesign(
      strict,
      { within_seller: 0.5, seller_cluster: 0.1, stepped: 0.1 },
      0.3,
    );
    expect(r.recommended).toBe('within_seller');
    expect(r.rows.filter((x) => !x.allowed).map((x) => x.facts.id)).toEqual([
      'seller_cluster',
      'stepped',
    ]);
  });
  it('honors an explicit design choice and says so', () => {
    const fixed = { ...input, design: { ...input.design, choice: 'seller_cluster' as const } };
    const r = recommendDesign(
      fixed,
      { within_seller: 0.2, seller_cluster: 0.5, stepped: 0.45 },
      0.3,
    );
    expect(r.chosen).toBe('seller_cluster');
    expect(r.recommended).toBe('within_seller');
    expect(r.reasons.join(' ')).toMatch(/as set in the inputs/);
  });
});
