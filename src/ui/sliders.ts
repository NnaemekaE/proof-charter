// Labeled range sliders. Every slider has a visible <label>, a live <output>, and native
// keyboard support (arrow keys, Page Up/Down, Home/End).

import { esc } from '../charter/format.ts';

export interface SliderSpec {
  id: string;
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  format: (v: number) => string;
  hint?: string;
}

export function sliderHtml(s: SliderSpec): string {
  const hintId = `${s.id}-hint`;
  return `<div class="slider">
<label for="${s.id}">${esc(s.label)}</label>
<div class="slider-row">
<input type="range" id="${s.id}" name="${s.id}" min="${s.min}" max="${s.max}" step="${s.step}" value="${s.value}"${s.hint ? ` aria-describedby="${hintId}"` : ''} aria-valuetext="${esc(s.format(s.value))}">
<output id="${s.id}-out" for="${s.id}">${esc(s.format(s.value))}</output>
</div>
${s.hint ? `<p class="hint" id="${hintId}">${esc(s.hint)}</p>` : ''}
</div>`;
}

/** Update a slider's range and value without re-rendering it (keeps keyboard focus). */
export function setSlider(root: ParentNode, s: SliderSpec): void {
  const el = root.querySelector<HTMLInputElement>(`#${s.id}`);
  const out = root.querySelector<HTMLOutputElement>(`#${s.id}-out`);
  if (!el || !out) return;
  el.min = String(s.min);
  el.max = String(s.max);
  el.step = String(s.step);
  el.value = String(s.value);
  el.setAttribute('aria-valuetext', s.format(s.value));
  out.textContent = s.format(s.value);
}

export function readSlider(root: ParentNode, id: string): number {
  const el = root.querySelector<HTMLInputElement>(`#${id}`);
  return el ? Number(el.value) : Number.NaN;
}
