// @typecheck strict
import assert from 'node:assert/strict';
import { appendFileSync, readFileSync } from 'node:fs';

// Cheerio's selector dependencies still import isTag from domutils 3.
// Restore the re-export while using the security fixes in domutils 4.
const directory = new URL('../node_modules/domutils/', import.meta.url);
/** @type {{version: string}} */
const metadata = JSON.parse(readFileSync(new URL('package.json', directory), 'utf8'));
assert.equal(metadata.version, '4.1.2', 'Reassess the Cheerio compatibility patch when updating domutils');

const entry = new URL('dist/index.js', directory);
const reExport = 'export { isTag } from "domhandler";';
if (!readFileSync(entry, 'utf8').includes(reExport)) {
    appendFileSync(entry, `\n${reExport}\n`);
}
