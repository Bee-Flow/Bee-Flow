// @typecheck strict
/**
 * Temporary backport for the server image until better-sqlite3 ships both fixes.
 * SQLite 3.54.1 amalgamation in better-sqlite3 13.2.0, pinned by package-lock.
 * https://github.com/sqlite/sqlite/commit/2f98790dd224128726c92a5771334d50fbab5f3a
 * https://github.com/sqlite/sqlite/commit/2e21a28e8d6f579abceae3e995797a866e83356e
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const file = 'node_modules/better-sqlite3/deps/sqlite3/sqlite3.c';
let source = readFileSync(file, 'utf8');
assert.equal(createHash('sha256').update(source).digest('hex'),
    '75a4760a7b9727a4c4c877aec92eacf39e52a8f2921ce00bd33be6d3a8e8e254',
    'Reassess the SQLite FTS5 backport before changing the bundled source');

/** @param {string} before @param {string} after */
function edit(before, after, count = 1) {
    assert.equal(source.split(before).length - 1, count, before);
    source = source.replaceAll(before, after);
}

// CVE-2026-154739. Move the padding constants ahead of the config and expression code.
const padding = '#define FTS5_DATA_ZERO_PADDING 8\n#define FTS5_DATA_PADDING 20';
edit(padding, '');
edit('#define FTS5_MAX_PAGE_SIZE', padding + '\n#define FTS5_MAX_PAGE_SIZE');
edit('pConfig->pgsz = pgsz;', 'pConfig->pgsz = MIN(pgsz, (0xFFFF - FTS5_DATA_PADDING));');
edit('fts5PutU16(&pPage->buf.p[2], (u16)pPage->buf.n);',
    'assert_nc( pPage->buf.n<=0xFFFF );\n  fts5PutU16(&pPage->buf.p[2], (u16)pPage->buf.n);');
edit('if( iVal<2 ){\n        /* This is a corrupt record.', 'if( iVal<2 || i>n ){\n        /* This is a corrupt record.');
edit('fts5BufferSet(&rc, &pPhrase->poslist, pIter->nData, pIter->pData);', `Fts5Buffer *pBuf = &pPhrase->poslist;
        pBuf->n = 0;
        if( 0==fts5BufferGrow(&rc, pBuf, pIter->nData+FTS5_DATA_ZERO_PADDING) ){
          fts5BufferSet(&rc, pBuf, pIter->nData, pIter->pData);
          memset(&pBuf->p[pBuf->n], 0, FTS5_DATA_ZERO_PADDING);
        }`);

// CVE-2026-154740. Never append to the posting finalized by advancing the hash scan.
edit('sqlite3Fts5HashScanNext(p->pHash);', 'sqlite3Fts5HashScanNext(p->pHash);\n      p->bDelete = 0;', 2);
edit('sqlite3_sourceid(void){ return SQLITE_SOURCE_ID; }',
    'sqlite3_sourceid(void){ return SQLITE_SOURCE_ID " +fts5-2f98790d-2e21a28e"; }', 2);
writeFileSync(file, source);
