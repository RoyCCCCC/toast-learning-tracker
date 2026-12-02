import { build } from 'esbuild';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

// The modal editor is standalone. Bundle its CodeMirror packages together
// and keep Obsidian's own runtime API external.
const output = 'dist/build/main.js';
const result = await build({
  entryPoints: ['src/main.js'],
  outfile: output,
  bundle: true,
  platform: 'browser',
  format: 'cjs',
  target: 'es2022',
  external: ['obsidian'],
  metafile: true,
  legalComments: 'eof',
});

const packages = new Map();
for (const input of Object.keys(result.metafile.inputs)) {
  const parts = input.replaceAll('\\', '/').split('/');
  const boundary = parts.lastIndexOf('node_modules');
  if (boundary < 0) continue;
  const end = boundary + (parts[boundary + 1].startsWith('@') ? 3 : 2);
  packages.set(parts.slice(0, end).join('/'), parts.slice(boundary + 1, end).join('/'));
}

const notices = [];
for (const [path, name] of [...packages].sort()) {
  const directory = resolve(path);
  const files = (await readdir(directory)).filter(file => /^(licen[cs]e|copying)(\.|$)/i.test(file)).sort();
  if (!files.length) throw new Error(`Bundled dependency lacks a license file: ${name}`);
  for (const file of files) {
    notices.push(`## ${name} — ${file}\n\n${(await readFile(resolve(directory, file), 'utf8')).trim()}`);
  }
}
await writeFile('dist/build/THIRD-PARTY-LICENSES.txt', notices.join('\n\n') + '\n');
