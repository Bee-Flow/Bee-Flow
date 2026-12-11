// Copy the files tsc does not emit next to the compiled main process: the
// shared transport seal is plain ES module JavaScript (a generated copy of
// server/shared/pqSeal, see scripts/shared-mirror.manifest.json), and the
// compiled main process loads it with a dynamic import().
import { cp, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const from = resolve(root, 'src/main/security/pqSeal');
const to = resolve(root, 'dist/main/security/pqSeal');

await mkdir(to, { recursive: true });
await cp(from, to, { recursive: true, filter: (src) => src.endsWith('.mjs') || !src.includes('.') });
console.log(`copied the transport seal -> ${to.replace(root + '/', '')}`);
