// One palette for the charter, the readout, and the live page. Text colors are checked for
// contrast in tests/a11y.test.ts (at least 4.5:1 on both surfaces).

export const PALETTE = {
  surface: '#ffffff',
  plane: '#f6f6f6',
  ink: '#191919',
  inkSecondary: '#545454',
  grid: '#e7e7e7',
  axis: '#a3a3a3',
  series: '#2370cd',
  seriesWash: '#dbe9fb',
  reference: '#191919',
  focus: '#0f4a96',
  chipSynthetic: '#fff1db',
  chipAssumption: '#eef3fb',
  chipMeasured: '#e8f5ea',
  chipIllustrative: '#f3eefb',
  chipNeutral: '#f0f0f0',
  border: '#c8c8c8',
} as const;

/** CSS custom properties for the palette, injected into every rendered page. */
export function paletteCss(): string {
  const lines = Object.entries(PALETTE).map(
    ([k, v]) => `  --${k.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}: ${v};`,
  );
  return `:root {\n${lines.join('\n')}\n}\n`;
}

/** WCAG relative luminance contrast ratio between two hex colors. */
export function contrastRatio(a: string, b: string): number {
  const lum = (hex: string): number => {
    const v = hex.replace('#', '');
    const ch = [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16) / 255);
    const lin = ch.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * lin[0]! + 0.7152 * lin[1]! + 0.0722 * lin[2]!;
  };
  const la = lum(a);
  const lb = lum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
