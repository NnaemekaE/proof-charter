import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { outputSha256, siteFingerprint, thirdPartyNotice } from './src/node/fingerprint.ts';

const root = resolve(import.meta.dirname);

// Puts the license notice of the bundled yaml package (ISC) at the top of the built page, after
// the charset declaration (which must stay inside the first 1024 bytes).
function notices(): Plugin {
  return {
    name: 'proof-charter-notices',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler: (html) =>
        html.replace(/(<meta charset="utf-8" ?\/?>)/, `$1\n${thirdPartyNotice(root)}`),
    },
  };
}

// Writes BUILD_INFO.json next to the built page: a fingerprint of the sources it was built
// from and the sha256 of the page itself, so CI can prove the committed site/ matches the
// committed sources and that nobody edited the built page by hand.
function buildInfo(): Plugin {
  let outDir = 'site';
  return {
    name: 'proof-charter-build-info',
    apply: 'build',
    configResolved(c) {
      outDir = c.build.outDir;
    },
    closeBundle() {
      const fp = siteFingerprint(root);
      const dir = resolve(root, outDir);
      mkdirSync(dir, { recursive: true });
      const info = {
        sources_sha256: fp.sha256,
        source_files: fp.files,
        output_sha256: outputSha256(join(dir, 'index.html')),
      };
      writeFileSync(join(dir, 'BUILD_INFO.json'), `${JSON.stringify(info, null, 2)}\n`);
    },
  };
}

export default defineConfig({
  base: './',
  build: {
    outDir: 'site',
    emptyOutDir: true,
    modulePreload: { polyfill: false },
    target: 'es2022',
  },
  worker: { format: 'iife' },
  plugins: [viteSingleFile(), notices(), buildInfo()],
});
