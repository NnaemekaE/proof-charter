// SVG charts as strings, so the Node CLI and the browser draw the same thing.
// One series per chart, one hue; values are labeled at the bar tip; a table carries the same
// numbers next to every chart.

import type { NullEffectPanel } from '../model/nullEffect.ts';
import type { PowerCell, PowerTable } from '../model/charter.ts';
import type { CharterInput } from '../model/schema.ts';
import { esc, signedPct } from './format.ts';

export const COLUMN_LABELS: Record<PowerCell['column'], string> = {
  within_seller: 'Within seller',
  seller_cluster: 'Seller clusters',
  stepped: 'Stepped rollout',
  reference: 'Accounts, no clustering',
};

/** Dot-and-whisker chart of the naive lift against a true effect of zero. */
export function nullEffectChart(panel: NullEffectPanel, width = 320, height = 112): string {
  const left = 16;
  const right = width - 16;
  const axisY = height - 26;
  const title = 'SYNTHETIC: naive touched vs untouched lift when the true effect is 0';
  if (panel.status !== 'imported') {
    const x0 = left + 0.3 * (right - left);
    return `<svg class="chart" role="img" aria-label="${esc(title)}: pending import" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
<title>${esc(title)}: pending import</title>
<line x1="${left}" y1="${axisY}" x2="${right}" y2="${axisY}" stroke="var(--axis, #a3a3a3)" stroke-width="1"/>
<line x1="${x0}" y1="14" x2="${x0}" y2="${axisY}" stroke="var(--reference, #191919)" stroke-width="1"/>
<text x="${x0 + 4}" y="22" font-size="10" fill="var(--ink-secondary, #545454)">true effect 0</text>
<text x="${x0 + 14}" y="${axisY - 24}" font-size="12" fill="var(--ink, #191919)">pending import</text>
<text x="${x0}" y="${axisY + 16}" font-size="10" text-anchor="middle" fill="var(--ink-secondary, #545454)">0%</text>
</svg>`;
  }
  const d = panel.data;
  const lo = Math.min(0, d.ci_low, d.naive_touched_vs_untouched_lift);
  const hi = Math.max(0, d.ci_high, d.naive_touched_vs_untouched_lift);
  const span = hi - lo || 1;
  const pad = span * 0.15;
  const x = (v: number): number => left + ((v - (lo - pad)) / (span + 2 * pad)) * (right - left);
  const yDot = axisY - 28;
  return `<svg class="chart" role="img" aria-label="${esc(title)}" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
<title>${esc(title)}</title>
<line x1="${left}" y1="${axisY}" x2="${right}" y2="${axisY}" stroke="var(--axis, #a3a3a3)" stroke-width="1"/>
<line x1="${x(0).toFixed(1)}" y1="14" x2="${x(0).toFixed(1)}" y2="${axisY}" stroke="var(--reference, #191919)" stroke-width="1"/>
<text x="${(x(0) + 4).toFixed(1)}" y="22" font-size="10" fill="var(--ink-secondary, #545454)">true effect 0</text>
<line x1="${x(d.ci_low).toFixed(1)}" y1="${yDot}" x2="${x(d.ci_high).toFixed(1)}" y2="${yDot}" stroke="var(--series, #2370cd)" stroke-width="2" stroke-linecap="round"/>
<circle cx="${x(d.naive_touched_vs_untouched_lift).toFixed(1)}" cy="${yDot}" r="5" fill="var(--series, #2370cd)" stroke="var(--surface, #ffffff)" stroke-width="2"><title>naive lift ${signedPct(d.naive_touched_vs_untouched_lift, 1)} (interval ${signedPct(d.ci_low, 1)} to ${signedPct(d.ci_high, 1)})</title></circle>
<text x="${x(d.naive_touched_vs_untouched_lift).toFixed(1)}" y="${yDot - 10}" font-size="11" text-anchor="middle" fill="var(--ink, #191919)">${signedPct(d.naive_touched_vs_untouched_lift, 1)}</text>
<text x="${left}" y="${axisY + 16}" font-size="10" fill="var(--ink-secondary, #545454)">${signedPct(lo - pad, 0)}</text>
<text x="${right}" y="${axisY + 16}" font-size="10" text-anchor="end" fill="var(--ink-secondary, #545454)">${signedPct(hi + pad, 0)}</text>
</svg>`;
}

/**
 * Small multiples, one per compared metric: a horizontal bar per design for the minimum
 * detectable effect, with the hypothesized lift as a reference line.
 */
export function mdeChart(power: PowerTable, input: CharterInput, width = 640): string {
  const metrics = [...new Set(power.cells.map((c) => c.metricId))].filter((m) =>
    power.cells.some((c) => c.metricId === m && c.applicable),
  );
  const rowH = 22;
  const labelW = 150;
  const blockGap = 30;
  const titleH = 18;
  const columns = ['within_seller', 'seller_cluster', 'stepped', 'reference'] as const;
  const blockH = titleH + columns.length * rowH + 8;
  const height = metrics.length * (blockH + blockGap) + 8;
  const plotL = labelW + 8;
  const plotR = width - 90;
  const label = input.is_synthetic ? 'SYNTHETIC' : 'ASSUMPTION';
  const aria = `${label} inputs: minimum detectable effect at ${Math.round(power.targetPower * 100)}% power, by design`;
  const parts: string[] = [
    `<svg class="chart" role="img" aria-label="${esc(aria)}" viewBox="0 0 ${width} ${height}" width="100%" xmlns="http://www.w3.org/2000/svg">`,
    `<title>${esc(aria)}</title>`,
  ];
  metrics.forEach((metricId, mi) => {
    const cells = columns.map((col) =>
      power.cells.find((c) => c.metricId === metricId && c.column === col),
    );
    const any = cells.find((c) => c !== undefined)!;
    const cap = Math.max(...cells.map((c) => c?.cap ?? 0));
    const hyp = any.hypothesizedLift;
    const scaleMax = cap;
    const x = (v: number): number => plotL + (Math.min(v, scaleMax) / scaleMax) * (plotR - plotL);
    const top = mi * (blockH + blockGap) + 4;
    parts.push(
      `<text x="0" y="${top + 12}" font-size="12" font-weight="600" fill="var(--ink, #191919)">${esc(metricId)} (baseline ${any.outcome === 'binary' ? `${(100 * any.baseline).toFixed(1)}%` : any.baseline.toFixed(3)} per account)</text>`,
    );
    const y0 = top + titleH;
    const yEnd = y0 + columns.length * rowH;
    parts.push(
      `<line x1="${plotL}" y1="${y0}" x2="${plotL}" y2="${yEnd}" stroke="var(--axis, #a3a3a3)" stroke-width="1"/>`,
    );
    for (const t of [0.25, 0.5, 0.75, 1]) {
      const gx = plotL + t * (plotR - plotL);
      parts.push(
        `<line x1="${gx.toFixed(1)}" y1="${y0}" x2="${gx.toFixed(1)}" y2="${yEnd}" stroke="var(--grid, #e7e7e7)" stroke-width="1"/>`,
        `<text x="${gx.toFixed(1)}" y="${yEnd + 12}" font-size="9" text-anchor="middle" fill="var(--ink-secondary, #545454)">${signedPct(t * scaleMax)}</text>`,
      );
    }
    columns.forEach((col, ci) => {
      const c = cells[ci];
      const y = y0 + ci * rowH;
      parts.push(
        `<text x="${labelW}" y="${y + rowH / 2 + 4}" font-size="11" text-anchor="end" fill="var(--ink, #191919)">${esc(COLUMN_LABELS[col])}</text>`,
      );
      if (!c || !c.applicable) {
        parts.push(
          `<text x="${plotL + 6}" y="${y + rowH / 2 + 4}" font-size="10" fill="var(--ink-secondary, #545454)">n/a</text>`,
        );
        return;
      }
      const barH = 12;
      const by = y + (rowH - barH) / 2;
      if (c.mde === null) {
        parts.push(
          `<rect x="${plotL}" y="${by}" width="${(plotR - plotL).toFixed(1)}" height="${barH}" fill="var(--series-wash, #dbe9fb)"><title>${esc(COLUMN_LABELS[col])}: not detectable up to ${signedPct(c.cap)}</title></rect>`,
          `<text x="${plotR + 4}" y="${y + rowH / 2 + 4}" font-size="10" fill="var(--ink, #191919)">not detectable</text>`,
        );
        return;
      }
      const w = Math.max(6, x(c.mde) - plotL);
      parts.push(
        `<path d="M${plotL},${by} h${(w - 4).toFixed(1)} a4,4 0 0 1 4,4 v${barH - 8} a4,4 0 0 1 -4,4 h${(-(w - 4)).toFixed(1)} z" fill="var(--series, #2370cd)"><title>${esc(COLUMN_LABELS[col])}: MDE ${signedPct(c.mde)}</title></path>`,
        `<text x="${(plotL + w + 4).toFixed(1)}" y="${y + rowH / 2 + 4}" font-size="10" fill="var(--ink, #191919)">${signedPct(c.mde)}</text>`,
      );
    });
    if (hyp !== null && hyp > 0 && hyp <= scaleMax) {
      const hx = x(hyp);
      parts.push(
        `<line x1="${hx.toFixed(1)}" y1="${y0 - 2}" x2="${hx.toFixed(1)}" y2="${yEnd}" stroke="var(--reference, #191919)" stroke-width="1.5"/>`,
        `<text x="${(hx + 3).toFixed(1)}" y="${y0 - 4}" font-size="9" fill="var(--ink, #191919)">hypothesized ${signedPct(hyp)}</text>`,
      );
    }
  });
  parts.push('</svg>');
  return parts.join('\n');
}
