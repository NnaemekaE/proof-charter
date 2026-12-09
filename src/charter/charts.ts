// SVG charts as strings, so the Node CLI and the browser draw the same thing.
// One series per chart, one hue; values are labeled at the bar tip; a table carries the same
// numbers next to every chart.

import type { NullEffectPanel } from '../model/nullEffect.ts';
import type { PowerCell, PowerTable } from '../model/charter.ts';
import type { CharterInput } from '../model/schema.ts';
import { esc, fmtLift, signedPct } from './format.ts';

export const COLUMN_LABELS: Record<PowerCell['column'], string> = {
  within_seller: 'Within seller',
  seller_cluster: 'Seller clusters',
  stepped: 'Stepped rollout',
  reference: 'Accounts, no clustering',
};

/** Dot-and-whisker chart of the naive lift against a true effect of zero. */
export function nullEffectChart(panel: NullEffectPanel, width = 320, height = 136): string {
  const left = 16;
  const right = width - 16;
  // Tick labels sit just under the axis; the legend gets its own line below them, so the two
  // never overlap at this width.
  const axisY = height - 38;
  const noun =
    panel.status !== 'imported'
      ? 'lift'
      : panel.unit === 'relative'
        ? 'relative lift'
        : 'win-rate difference';
  const title = `SYNTHETIC: naive ${noun} when the true effect is 0`;
  const head = `<text x="0" y="11" font-size="10" font-weight="600" fill="var(--ink, #191919)">${esc(title)}</text>`;
  if (panel.status !== 'imported') {
    const x0 = left + 0.3 * (right - left);
    return `<svg class="chart" role="img" aria-label="${esc(title)}: result pending import" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
<title>${esc(title)}: result pending import</title>
${head}
<line x1="${left}" y1="${axisY}" x2="${right}" y2="${axisY}" stroke="var(--axis, #a3a3a3)" stroke-width="1"/>
<line x1="${x0}" y1="24" x2="${x0}" y2="${axisY}" stroke="var(--reference, #191919)" stroke-width="1"/>
<text x="${x0 + 4}" y="32" font-size="10" fill="var(--ink-secondary, #545454)">true effect 0</text>
<text x="${x0 + 14}" y="${axisY - 24}" font-size="12" fill="var(--ink, #191919)">Result pending import</text>
<text x="${x0}" y="${axisY + 16}" font-size="10" text-anchor="middle" fill="var(--ink-secondary, #545454)">0%</text>
</svg>`;
  }
  const d = panel.data;
  const f = (v: number, digits = 1): string => fmtLift(v, panel.unit, digits);
  const def = typeof d.params['interval_definition'] === 'string';
  const whisker = def ? 'whiskers: middle 95% of runs' : 'whiskers: range reported by the producer';
  const lo = Math.min(0, d.ci_low, d.naive_touched_vs_untouched_lift);
  const hi = Math.max(0, d.ci_high, d.naive_touched_vs_untouched_lift);
  const span = hi - lo || 1;
  const pad = span * 0.15;
  const x = (v: number): number => left + ((v - (lo - pad)) / (span + 2 * pad)) * (right - left);
  const yDot = axisY - 28;
  return `<svg class="chart" role="img" aria-label="${esc(title)}; dot: average over runs; ${esc(whisker)}" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
<title>${esc(title)}; dot: average over runs; ${esc(whisker)}</title>
${head}
<line x1="${left}" y1="${axisY}" x2="${right}" y2="${axisY}" stroke="var(--axis, #a3a3a3)" stroke-width="1"/>
<line x1="${x(0).toFixed(1)}" y1="24" x2="${x(0).toFixed(1)}" y2="${axisY}" stroke="var(--reference, #191919)" stroke-width="1"/>
<text x="${(x(0) + 4).toFixed(1)}" y="32" font-size="10" fill="var(--ink-secondary, #545454)">true effect 0</text>
<line x1="${x(d.ci_low).toFixed(1)}" y1="${yDot}" x2="${x(d.ci_high).toFixed(1)}" y2="${yDot}" stroke="var(--series, #2370cd)" stroke-width="2" stroke-linecap="round"/>
<circle cx="${x(d.naive_touched_vs_untouched_lift).toFixed(1)}" cy="${yDot}" r="5" fill="var(--series, #2370cd)" stroke="var(--surface, #ffffff)" stroke-width="2"><title>average ${noun} ${f(d.naive_touched_vs_untouched_lift)} (${esc(whisker)}: ${f(d.ci_low)} to ${f(d.ci_high)})</title></circle>
<text x="${x(d.naive_touched_vs_untouched_lift).toFixed(1)}" y="${yDot - 10}" font-size="11" text-anchor="middle" fill="var(--ink, #191919)">${f(d.naive_touched_vs_untouched_lift)}</text>
<text x="${left}" y="${axisY + 14}" font-size="10" fill="var(--ink-secondary, #545454)">${f(lo - pad, 0)}</text>
<text x="${right}" y="${axisY + 14}" font-size="10" text-anchor="end" fill="var(--ink-secondary, #545454)">${f(hi + pad, 0)}</text>
<text x="${(left + right) / 2}" y="${axisY + 30}" font-size="9" text-anchor="middle" fill="var(--ink-secondary, #545454)">dot: average over runs; ${esc(whisker)}</text>
</svg>`;
}

/** Round tick step (as a fraction) giving at most `maxTicks` ticks above zero up to `max`. */
export function tickStep(max: number, maxTicks = 5): number {
  const steps = [0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5];
  for (const st of steps) if (max / st <= maxTicks) return st;
  return steps[steps.length - 1]!;
}

/**
 * Small multiples, one per compared metric: a horizontal bar per design for the minimum
 * detectable effect, with the hypothesized lift as a reference line. The visible title carries
 * the input label and the numbers label, so a screenshot of the chart alone is labeled.
 */
export function mdeChart(
  power: PowerTable,
  input: CharterInput,
  labels: { inputs: string; numbers: 'MEASURED' | 'ILLUSTRATIVE' },
  width = 640,
): string {
  const metrics = [...new Set(power.cells.map((c) => c.metricId))].filter((m) =>
    power.cells.some((c) => c.metricId === m && c.applicable),
  );
  const rowH = 22;
  const labelW = 150;
  const blockGap = 30;
  const titleH = 32;
  const headH = 66;
  const columns = ['within_seller', 'seller_cluster', 'stepped', 'reference'] as const;
  const blockH = titleH + columns.length * rowH + 22;
  const height = headH + metrics.length * (blockH + blockGap) + 8;
  const plotL = labelW + 8;
  const plotR = width - 90;
  const label = `${labels.inputs} inputs, ${labels.numbers} numbers`;
  const what = `Smallest lift detectable at ${Math.round(power.targetPower * 100)}% power by day ${input.proof.window_days}, by design`;
  const heading = `${label}: ${what.charAt(0).toLowerCase()}${what.slice(1)}`;
  const parts: string[] = [
    `<svg class="chart" role="img" aria-label="${esc(heading)}" viewBox="0 0 ${width} ${height}" width="100%" xmlns="http://www.w3.org/2000/svg">`,
    `<title>${esc(heading)}</title>`,
    `<text x="0" y="14" font-size="13" font-weight="600" fill="var(--ink, #191919)">${esc(label)}</text>`,
    `<text x="0" y="31" font-size="13" font-weight="600" fill="var(--ink, #191919)">${esc(what)}</text>`,
    `<text x="0" y="46" font-size="10" fill="var(--ink-secondary, #545454)">Bars: minimum detectable relative lift (shorter is better). Line: hypothesized lift.</text>`,
    `<text x="0" y="59" font-size="10" fill="var(--ink-secondary, #545454)">A rung is detectable only if its true lift is at least its bar.</text>`,
  ];
  metrics.forEach((metricId, mi) => {
    const cells = columns.map((col) =>
      power.cells.find((c) => c.metricId === metricId && c.column === col),
    );
    const any = cells.find((c) => c !== undefined)!;
    const cap = Math.max(...cells.map((c) => c?.cap ?? 0));
    const hyp = any.hypothesizedLift;
    const step = tickStep(cap);
    const scaleMax = cap;
    const x = (v: number): number => plotL + (Math.min(v, scaleMax) / scaleMax) * (plotR - plotL);
    const top = headH + mi * (blockH + blockGap) + 4;
    parts.push(
      `<text x="0" y="${top + 12}" font-size="12" font-weight="600" fill="var(--ink, #191919)">${esc(metricId)} (baseline ${any.outcome === 'binary' ? `${(100 * any.baseline).toFixed(1)}%` : any.baseline.toFixed(3)} per account)</text>`,
    );
    const y0 = top + titleH;
    const yEnd = y0 + columns.length * rowH;
    parts.push(
      `<line x1="${plotL}" y1="${y0}" x2="${plotL}" y2="${yEnd}" stroke="var(--axis, #a3a3a3)" stroke-width="1"/>`,
    );
    for (let t = 0; t <= scaleMax + 1e-9; t += step) {
      const gx = x(t);
      parts.push(
        `<line x1="${gx.toFixed(1)}" y1="${y0}" x2="${gx.toFixed(1)}" y2="${yEnd}" stroke="var(--grid, #e7e7e7)" stroke-width="1"/>`,
        `<text x="${gx.toFixed(1)}" y="${yEnd + 12}" font-size="9" text-anchor="middle" fill="var(--ink-secondary, #545454)">${t === 0 ? '0%' : signedPct(t)}</text>`,
      );
    }
    parts.push(
      `<text x="${((plotL + plotR) / 2).toFixed(1)}" y="${yEnd + 24}" font-size="9" text-anchor="middle" fill="var(--ink-secondary, #545454)">minimum detectable relative lift (axis ends at the search cap, ${signedPct(cap)})</text>`,
    );
    columns.forEach((col, ci) => {
      const c = cells[ci];
      const y = y0 + ci * rowH;
      parts.push(
        `<text x="${labelW}" y="${y + rowH / 2 + 4}" font-size="11" text-anchor="end" fill="var(--ink, #191919)">${esc(COLUMN_LABELS[col])}</text>`,
      );
      if (!c || !c.applicable) {
        // Keep "n/a" clear of the hypothesized line when the line sits near the axis.
        const nearHyp = hyp !== null && hyp > 0 && hyp <= scaleMax && x(hyp) < plotL + 40;
        const nx = nearHyp ? x(hyp) + 6 : plotL + 6;
        parts.push(
          `<text x="${nx.toFixed(1)}" y="${y + rowH / 2 + 4}" font-size="10" fill="var(--ink-secondary, #545454)">n/a</text>`,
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
      // The label sits on its own line between the panel title and the plot, so it never
      // overprints the title.
      parts.push(
        `<line x1="${hx.toFixed(1)}" y1="${y0 - 2}" x2="${hx.toFixed(1)}" y2="${yEnd}" stroke="var(--reference, #191919)" stroke-width="1.5"/>`,
        `<text x="${(hx + 3).toFixed(1)}" y="${y0 - 5}" font-size="9" fill="var(--ink, #191919)">hypothesized ${signedPct(hyp)}</text>`,
      );
    }
  });
  parts.push('</svg>');
  return parts.join('\n');
}
