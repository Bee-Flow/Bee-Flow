'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { listChildPrefixes, listDated, storeListings } = require('./datedListing.mts');

function localDeps(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dated-listing-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const put = (key, mtime) => {
        const file = path.join(root, key);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, 'x');
        if (mtime) fs.utimesSync(file, mtime, mtime);
    };
    return { put, deps: { mode: 'local', localPathFor: (key) => path.join(root, key), s3: null, bucket: 'b' } };
}

test('local: the child prefixes one level down, and every object with its time, side files left out', async (t) => {
    const { put, deps } = localDeps(t);
    const old = new Date('2026-01-02T00:00:00Z');
    put('users/a/previews/p1.pdf', old);
    put('users/a/previews/p1.pdf.meta');
    put('users/a/previews/sub/p2.pdf');
    put('users/b/uploads/f.docx');
    assert.deepEqual((await listChildPrefixes('users/', deps)).sort(), ['users/a/', 'users/b/']);
    const listed = await listDated('users/a/previews/', deps);
    assert.deepEqual(listed.map((o) => o.key).sort(), ['users/a/previews/p1.pdf', 'users/a/previews/sub/p2.pdf']);
    assert.equal(listed.find((o) => o.key.endsWith('p1.pdf')).lastModified.getTime(), old.getTime());
    assert.deepEqual(await listDated('users/c/previews/', deps), []);
    assert.deepEqual(await listChildPrefixes('nothing/', deps), []);
});

test('s3: pages through the listing with and without a delimiter', async () => {
    const sent = [];
    const pages = [
        { CommonPrefixes: [{ Prefix: 'users/a/' }], IsTruncated: true, NextContinuationToken: 't1' },
        { CommonPrefixes: [{ Prefix: 'users/b/' }], IsTruncated: false },
    ];
    const deps = { mode: 's3', localPathFor: () => '', bucket: 'b', s3: { send: async (cmd) => { sent.push(cmd.input); return pages.shift(); } } };
    assert.deepEqual(await listChildPrefixes('users/', deps), ['users/a/', 'users/b/']);
    assert.equal(sent[0].Delimiter, '/');
    assert.equal(sent[1].ContinuationToken, 't1');
    const when = new Date('2026-03-04T00:00:00Z');
    const dated = { mode: 's3', localPathFor: () => '', bucket: 'b', s3: { send: async (cmd) => { sent.push(cmd.input); return { Contents: [{ Key: 'users/a/previews/x.pdf', LastModified: when }] }; } } };
    assert.deepEqual(await listDated('users/a/previews/', dated), [{ key: 'users/a/previews/x.pdf', lastModified: when }]);
    assert.equal(sent.at(-1).Delimiter, undefined);
});

test('the store\'s bound listings read its state at call time, not when they were made', async (t) => {
    const { put, deps } = localDeps(t);
    put('users/a/previews/p.pdf');
    let state = { mode: null, localPathFor: () => '', s3: null, bucket: 'b' };
    const bound = storeListings(() => state);
    state = deps;
    assert.deepEqual(await bound.listChildPrefixes('users/'), ['users/a/']);
    assert.equal((await bound.listDated('users/a/previews/')).length, 1);
});
