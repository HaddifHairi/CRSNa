import { cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';

const types = {
  mjs: 'text/javascript; charset=utf-8',
  png: 'image/png',
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  svg: 'image/svg+xml',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
};
const assets = {};
for (const entry of await readdir('dist', { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue;
  const path = `${entry.parentPath}/${entry.name}`;
  const type = types[entry.name.split('.').at(-1)];
  if (!type) throw new Error(`Unsupported asset ${path}`);
  assets[path.slice(4)] = [type, await readFile(path, 'base64')];
}
await mkdir('dist/server', { recursive: true });
await mkdir('dist/.openai', { recursive: true });
await writeFile('dist/server/assets.mjs', `export const assets = Object.assign(Object.create(null), ${JSON.stringify(assets)});\n`);
await cp('worker.mjs', 'dist/server/index.js');
for (const file of ['reports.mjs', 'staff.mjs', 'staff-worker.mjs', 'nodes.mjs']) await cp(file, 'dist/server/' + file);
try {
  await cp('.openai/hosting.json', 'dist/.openai/hosting.json');
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
