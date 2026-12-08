import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { siteFingerprint } from './src/node/fingerprint.ts';

const root = resolve(import.meta.dirname);

// Writes BUILD_INFO.json next to the built page: a fingerprint of the sources it was built
// from, so CI can prove the committed site/ matches the committed sources.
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
      writeFileSync(
        join(dir, 'BUILD_INFO.json'),
        `${JSON.stringify({ sources_sha256: fp.sha256, source_files: fp.files }, null, 2)}\n`,
      );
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
  plugins: [viteSingleFile(), buildInfo()],
});
