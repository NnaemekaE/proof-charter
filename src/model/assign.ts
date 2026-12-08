// Seeded, stratified assignment from a pasted account list, plus the balance table.
// Runs entirely in the browser (or in Node for tests). Nothing is sent anywhere.
//
// Input order never matters: rows are sorted by account id inside each stratum before the
// seeded shuffle, so the same list and seed always give the same assignment.

import { parseCsv, toCsv } from './csv.ts';
import { Rng, hashString } from './rng.ts';
import type { DesignId } from './schema.ts';
import { canonicalJson, sha256Text } from './sha256.ts';
import { mean, sd } from './stats.ts';

export interface AccountRow {
  account_id: string;
  seller_id: string;
  segment: string;
  pre_period_pipeline: number | null;
  /** Any other input columns, carried through to the assignment file unchanged. */
  extra: Record<string, string>;
}

export interface ParsedAccounts {
  rows: AccountRow[];
  errors: string[];
  warnings: string[];
  extraColumns: string[];
}

const REQUIRED = ['account_id', 'seller_id'];

export function parseAccounts(text: string): ParsedAccounts {
  const errors: string[] = [];
  const warnings: string[] = [];
  const table = parseCsv(text);
  if (table.length < 2)
    return {
      rows: [],
      errors: ['need a header row and at least one account'],
      warnings,
      extraColumns: [],
    };
  const header = table[0]!.map((h) => h.trim().toLowerCase());
  for (const r of REQUIRED) if (!header.includes(r)) errors.push(`missing column ${r}`);
  if (new Set(header).size !== header.length) errors.push('duplicate column names');
  if (errors.length) return { rows: [], errors, warnings, extraColumns: [] };
  const known = new Set(['account_id', 'seller_id', 'segment', 'pre_period_pipeline']);
  const reserved = new Set(OUTPUT_COLUMNS);
  const extraColumns = header.filter((h) => !known.has(h) && !reserved.has(h));
  for (const h of header)
    if (reserved.has(h) && !known.has(h))
      warnings.push(`column ${h} is replaced by the assignment output`);
  const col = (name: string): number => header.indexOf(name);
  const iA = col('account_id');
  const iS = col('seller_id');
  const iG = col('segment');
  const iP = col('pre_period_pipeline');
  if (iG < 0) warnings.push('no segment column: every account is in one segment');
  if (iP < 0) warnings.push('no pre_period_pipeline column: balance is checked on segment only');
  const seen = new Set<string>();
  const rows: AccountRow[] = [];
  table.slice(1).forEach((cells, k) => {
    const line = k + 2;
    const account = (cells[iA] ?? '').trim();
    const seller = (cells[iS] ?? '').trim();
    if (!account) {
      errors.push(`line ${line}: empty account_id`);
      return;
    }
    if (!seller) errors.push(`line ${line}: empty seller_id`);
    if (seen.has(account)) errors.push(`line ${line}: duplicate account_id ${account}`);
    seen.add(account);
    let pipe: number | null = null;
    if (iP >= 0) {
      const raw = (cells[iP] ?? '').trim();
      if (raw !== '') {
        pipe = Number(raw);
        if (!Number.isFinite(pipe)) {
          errors.push(`line ${line}: pre_period_pipeline is not a number`);
          pipe = null;
        }
      }
    }
    const extra: Record<string, string> = {};
    for (const h of extraColumns) extra[h] = (cells[header.indexOf(h)] ?? '').trim();
    rows.push({
      account_id: account,
      seller_id: seller,
      segment: iG >= 0 ? (cells[iG] ?? '').trim() || '(blank)' : '(all)',
      pre_period_pipeline: pipe,
      extra,
    });
  });
  return { rows, errors, warnings, extraColumns };
}

export interface AssignOptions {
  design: DesignId;
  seed: number;
  /** Stratify by seller and segment instead of seller alone (within-seller design). */
  stratifyBySegment: boolean;
  /** Stepped design: number of periods inside the window. */
  periods: number;
  windowDays: number;
}

export interface Assignment extends AccountRow {
  arm: string;
  stratum: string;
  /** First day with the tool (1 = day 1); null for accounts that get it after the readout. */
  start_day: number | null;
}

export interface AssignmentResult {
  assignments: Assignment[];
  inputSha256: string;
  assignmentId: string;
  arms: string[];
  /** The arm that has no tool during the whole window. */
  controlArm: string;
  notes: string[];
}

function byId(a: AccountRow, b: AccountRow): number {
  return a.account_id < b.account_id ? -1 : a.account_id > b.account_id ? 1 : 0;
}

export function inputFingerprint(rows: AccountRow[]): string {
  return sha256Text(canonicalJson([...rows].sort(byId)));
}

export function assignAccounts(rows: AccountRow[], opts: AssignOptions): AssignmentResult {
  const inputSha256 = inputFingerprint(rows);
  const assignmentId = sha256Text(
    canonicalJson({
      input: inputSha256,
      design: opts.design,
      seed: opts.seed,
      stratifyBySegment: opts.stratifyBySegment,
      periods: opts.periods,
      windowDays: opts.windowDays,
    }),
  ).slice(0, 16);
  const rng = new Rng(opts.seed, hashString(`assign|${opts.design}`));
  const notes: string[] = [];
  const out: Assignment[] = [];
  const sellers = [...new Set(rows.map((r) => r.seller_id))].sort();

  if (opts.design === 'within_seller') {
    const strata = new Map<string, AccountRow[]>();
    for (const r of rows) {
      const key = opts.stratifyBySegment ? `${r.seller_id}|${r.segment}` : r.seller_id;
      const list = strata.get(key) ?? [];
      list.push(r);
      strata.set(key, list);
    }
    let singles = 0;
    for (const key of [...strata.keys()].sort()) {
      const list = rng.shuffle([...strata.get(key)!].sort(byId));
      let nT = Math.floor(list.length / 2);
      if (list.length % 2 === 1 && rng.uniform() < 0.5) nT += 1;
      if (list.length === 1) singles++;
      list.forEach((r, j) =>
        out.push({
          ...r,
          arm: j < nT ? 'treatment' : 'control',
          stratum: key,
          start_day: j < nT ? 1 : null,
        }),
      );
    }
    if (singles)
      notes.push(
        `${singles} stratum(s) hold a single account; each was assigned by a seeded coin.`,
      );
    out.sort(byId);
    return {
      assignments: out,
      inputSha256,
      assignmentId,
      arms: ['treatment', 'control'],
      controlArm: 'control',
      notes,
    };
  }

  const order = rng.shuffle([...sellers]);
  if (opts.design === 'seller_cluster') {
    let nT = Math.floor(order.length / 2);
    if (order.length % 2 === 1 && rng.uniform() < 0.5) nT += 1;
    const treatedSellers = new Set(order.slice(0, nT));
    for (const r of rows) {
      const t = treatedSellers.has(r.seller_id);
      out.push({
        ...r,
        arm: t ? 'treatment' : 'control',
        stratum: r.seller_id,
        start_day: t ? 1 : null,
      });
    }
    out.sort(byId);
    return {
      assignments: out,
      inputSha256,
      assignmentId,
      arms: ['treatment', 'control'],
      controlArm: 'control',
      notes,
    };
  }

  // stepped: groups 1..P+1; group g starts on day 1 + (g - 1) * periodDays; the last group
  // starts after the readout.
  const P = opts.periods;
  const periodDays = Math.round(opts.windowDays / P);
  const groupOf = new Map<string, number>();
  order.forEach((s, j) => groupOf.set(s, (j % (P + 1)) + 1));
  for (const r of rows) {
    const g = groupOf.get(r.seller_id)!;
    out.push({
      ...r,
      arm: `group_${g}`,
      stratum: r.seller_id,
      start_day: g <= P ? 1 + (g - 1) * periodDays : null,
    });
  }
  out.sort(byId);
  const arms = Array.from({ length: P + 1 }, (_, k) => `group_${k + 1}`);
  notes.push(
    `group_${P + 1} gets the tool after the readout and is the control for the whole window.`,
  );
  return { assignments: out, inputSha256, assignmentId, arms, controlArm: `group_${P + 1}`, notes };
}

export interface BalanceRow {
  variable: string;
  /** Per-arm summary in arm order. */
  values: string[];
  /** Largest absolute standardized difference against the control arm. */
  maxAbsDiff: number;
  unit: 'SMD' | 'pp';
  flagged: boolean;
}

export interface BalanceTable {
  arms: string[];
  counts: number[];
  rows: BalanceRow[];
  sellersSplit: { both: number; total: number } | null;
}

/** Threshold above which a standardized mean difference is flagged (a common rule of thumb). */
export const SMD_FLAG = 0.1;
/** Threshold for segment share differences, in percentage points. */
export const SHARE_FLAG_PP = 10;

export function balanceTable(res: AssignmentResult, design: DesignId): BalanceTable {
  const { arms, controlArm, assignments } = res;
  const byArm = arms.map((a) => assignments.filter((x) => x.arm === a));
  const counts = byArm.map((g) => g.length);
  const rows: BalanceRow[] = [];
  const ctrl = byArm[arms.indexOf(controlArm)]!;
  const pipes = (g: Assignment[]): number[] =>
    g.map((x) => x.pre_period_pipeline).filter((v): v is number => v !== null);
  if (assignments.some((x) => x.pre_period_pipeline !== null)) {
    const c = pipes(ctrl);
    let maxAbs = 0;
    const values = byArm.map((g) => {
      const v = pipes(g);
      const m = mean(v);
      const s = sd(v);
      if (g !== ctrl && v.length > 1 && c.length > 1) {
        const pooled = Math.sqrt((s * s + sd(c) ** 2) / 2);
        const smd = pooled > 0 ? (m - mean(c)) / pooled : 0;
        maxAbs = Math.max(maxAbs, Math.abs(smd));
      }
      return v.length ? `${fmtNum(m)} (sd ${fmtNum(s)})` : 'n/a';
    });
    rows.push({
      variable: 'pre_period_pipeline: mean (sd)',
      values,
      maxAbsDiff: maxAbs,
      unit: 'SMD',
      flagged: maxAbs > SMD_FLAG,
    });
  }
  const segments = [...new Set(assignments.map((x) => x.segment))].sort();
  if (segments.length > 1) {
    for (const seg of segments) {
      const share = (g: Assignment[]): number =>
        g.length ? g.filter((x) => x.segment === seg).length / g.length : 0;
      const cs = share(ctrl);
      let maxPp = 0;
      const values = byArm.map((g) => {
        const s = share(g);
        if (g !== ctrl) maxPp = Math.max(maxPp, Math.abs(s - cs) * 100);
        return `${(100 * s).toFixed(1)}%`;
      });
      rows.push({
        variable: `segment = ${seg}: share`,
        values,
        maxAbsDiff: maxPp,
        unit: 'pp',
        flagged: maxPp > SHARE_FLAG_PP,
      });
    }
  }
  let sellersSplit: BalanceTable['sellersSplit'] = null;
  if (design === 'within_seller') {
    const sellers = new Map<string, Set<string>>();
    for (const a of assignments) {
      const s = sellers.get(a.seller_id) ?? new Set<string>();
      s.add(a.arm);
      sellers.set(a.seller_id, s);
    }
    sellersSplit = {
      both: [...sellers.values()].filter((s) => s.size === 2).length,
      total: sellers.size,
    };
  }
  return { arms, counts, rows, sellersSplit };
}

function fmtNum(x: number): string {
  if (!Number.isFinite(x)) return 'n/a';
  return Math.abs(x) >= 1000 ? Math.round(x).toLocaleString('en-US') : x.toFixed(2);
}

export const OUTPUT_COLUMNS = [
  'account_id',
  'seller_id',
  'segment',
  'pre_period_pipeline',
  'arm',
  'start_day',
  'stratum',
  'design',
  'seed',
  'assignment_id',
  'input_sha256',
];

export function assignmentCsv(
  res: AssignmentResult,
  opts: AssignOptions,
  extraColumns: string[] = [],
): string {
  return toCsv(
    [...OUTPUT_COLUMNS, ...extraColumns],
    res.assignments.map((a) => [
      a.account_id,
      a.seller_id,
      a.segment,
      a.pre_period_pipeline,
      a.arm,
      a.start_day,
      a.stratum,
      opts.design,
      opts.seed,
      res.assignmentId,
      res.inputSha256,
      ...extraColumns.map((c) => a.extra[c] ?? ''),
    ]),
  );
}
