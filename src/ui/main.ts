// Browser entry point. Everything the page needs is bundled into one HTML file, so it opens
// from disk with no server and no network.

import './app.css';
import printCss from '../charter/print.css?raw';
import velocityYaml from '../../scenarios/velocity_example.yaml?raw';
import enterpriseYaml from '../../scenarios/SYNTHETIC_enterprise.yaml?raw';
import sampleCsv from '../../data/examples/SYNTHETIC_accounts.csv?raw';
import PowerWorker from '../model/power.worker.ts?worker&inline';
import { paletteCss } from '../charter/palette.ts';
import { resolveNullEffect } from '../model/nullEffect.ts';
import { mountApp } from './App.ts';
import { createPowerClient } from './powerClient.ts';

// The imported null-effect file and its provenance stamp, if `npm run import` has run.
const imported = import.meta.glob('../../data/SYNTHETIC/null_effect*.json', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;
const dataText = imported['../../data/SYNTHETIC/null_effect.json'];
const provText = imported['../../data/SYNTHETIC/null_effect.provenance.json'];
const nullEffect = resolveNullEffect(
  dataText !== undefined && provText !== undefined
    ? { text: dataText, provenanceText: provText }
    : null,
);

const style = document.createElement('style');
style.textContent = `${paletteCss()}${printCss}`;
document.head.appendChild(style);

function download(name: string, mime: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: `${mime};charset=utf-8` }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Links to the committed MEASURED charters: next to site/ in a clone (file://), or staged beside
// the page when it is published.
const prefix = location.protocol === 'file:' ? '../' : '';

mountApp(document.getElementById('app')!, {
  scenarios: [
    {
      id: 'SYNTHETIC_enterprise',
      label: 'SYNTHETIC enterprise team (800 accounts)',
      yaml: enterpriseYaml,
    },
    {
      id: 'velocity_example',
      label: 'An illustrative velocity example (ASSUMPTION)',
      yaml: velocityYaml,
    },
  ],
  css: printCss,
  sampleCsv,
  nullEffect,
  power: createPowerClient(() => new PowerWorker()),
  download,
  print: () => window.print(),
  links: [
    {
      label: 'SYNTHETIC enterprise charter',
      href: `${prefix}charters/SYNTHETIC_enterprise.charter.html`,
    },
    { label: 'velocity example charter', href: `${prefix}charters/velocity_example.charter.html` },
    { label: 'RESULTS.md', href: `${prefix}RESULTS.md` },
  ],
});
