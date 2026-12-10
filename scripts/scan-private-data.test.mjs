/**
 * The repository privacy scan reads what Git would send and keeps values out of its findings.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const SCANNER = join(ROOT, 'scripts', 'scan-private-data.mjs');
const NON_EXAMPLE = ['mailbox', 'sample-organisation.unregistered'].join('@');
const GIT_ENV = { ...process.env, GITHUB_ACTIONS: 'false' };

function workspace(t) {
    const root = mkdtempSync(join(tmpdir(), 'beeflow-private-data-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const cwd = join(root, 'checkout');
    mkdirSync(cwd);
    const git = (...args) => execFileSync('git', args, { cwd, env: GIT_ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    git('init', '-b', 'main');
    git('config', 'user.name', 'Test Author');
    git('config', 'user.email', 'author@example.invalid');
    git('config', 'commit.gpgsign', 'false');
    git('config', 'core.hooksPath', join(root, 'hooks'));
    function write(file, value) {
        const path = join(cwd, file);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, value);
    }
    const scan = (args, { input, hosted = false } = {}) => spawnSync(process.execPath, [SCANNER, ...args], {
        cwd, encoding: 'utf8', env: { ...GIT_ENV, GITHUB_ACTIONS: String(hosted) }, input,
    });
    write('README.md', '# Sample project\n');
    git('add', 'README.md');
    git('commit', '-m', 'Start');
    return { root, cwd, write, git, scan };
}

test('a staged fixture is scanned from the index, and its content stays out of scanner output', (t) => {
    const w = workspace(t);
    const file = 'fixtures/mail sample.jsonl';
    w.write(file, JSON.stringify({ email: NON_EXAMPLE }) + '\n');
    w.git('add', file);
    w.write(file, '{"email":"person@example.invalid"}\n');
    const local = w.scan(['--staged']);
    assert.equal(local.status, 1);
    assert.match(local.stderr, /mail sample\.jsonl":1 \[non-example-email\]/);
    assert.ok(!local.stderr.includes(NON_EXAMPLE));
    const hosted = w.scan(['--staged'], { hosted: true });
    assert.match(hosted.stderr, /file 1:1 \[non-example-email\]/);
    assert.ok(!hosted.stderr.includes(file));
    w.git('add', file);
    assert.equal(w.scan(['--staged']).status, 0);
});

test('an inherited fixture address can be removed or left untouched while changing another line', (t) => {
    const w = workspace(t);
    const file = 'fixtures/mail.csv';
    w.write(file, `case,email\nold,${NON_EXAMPLE}\n`);
    w.git('add', file);
    w.git('commit', '-m', 'Sample fixture baseline');
    w.write(file, `case,email\nold,${NON_EXAMPLE}\nnew,person@sub.example.net\n`);
    w.git('add', file);
    assert.equal(w.scan(['--staged']).status, 0);
    w.write(file, 'case,email\nnew,person@sub.example.net\n');
    w.git('add', file);
    assert.equal(w.scan(['--staged']).status, 0);
});

test('fixture URLs with userinfo and property annotations do not read as email addresses', (t) => {
    const w = workspace(t);
    const url = `https://user:${NON_EXAMPLE}/asset`;
    w.write('fixtures/link.jsonl', JSON.stringify({ url, '@metadata.download.url': 'file' }) + '\n');
    w.git('add', 'fixtures/link.jsonl');
    assert.equal(w.scan(['--staged']).status, 0);
});

test('local terms match accents and separators in text and filenames without printing the term', (t) => {
    const w = workspace(t);
    w.write('.git/info/private-data-terms', '# Synthetic term\nNördwerk Zonen\n');
    w.write('src/placeholder.ts', '// nordwerk_zonen\n');
    w.write('notes/nordwerk-zonen.txt', 'one line\n');
    w.git('add', 'src/placeholder.ts', 'notes/nordwerk-zonen.txt');
    const result = w.scan(['--staged']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /file 1 \[private-term-in-filename\]/);
    assert.match(result.stderr, /placeholder\.ts":1 \[private-term\]/);
    assert.doesNotMatch(result.stderr, /nordwerk|nördwerk/i);
});

test('office attachments and attributed transcripts are flagged, including draft text read from stdin', (t) => {
    const w = workspace(t);
    const transcript = '[First Participant] 00:01 - 00:03: Hello.\n[Second Participant] 00:04 - 00:10: Morning.\n';
    w.write('notes/weekly-call.md', transcript);
    w.write('sample.xlsx', Buffer.from([0x50, 0x4b, 0, 0]));
    w.git('add', 'notes/weekly-call.md', 'sample.xlsx');
    const result = w.scan(['--staged']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /weekly-call\.md":1 \[attributed-transcript\]/);
    assert.match(result.stderr, /sample\.xlsx" \[private-attachment-format\]/);
    const draft = w.scan(['--stdin'], { input: transcript });
    assert.equal(draft.status, 1);
    assert.match(draft.stderr, /draft text:1 \[attributed-transcript\]/);
    assert.doesNotMatch(draft.stderr, /Participant/);
    assert.equal(w.scan(['--stdin'], { input: transcript.replace('First Participant', 'Speaker 1').replace('Second Participant', 'Speaker 2') }).status, 0);
});

test('range and pre-push report a removed fixture value from its original commit', (t) => {
    const w = workspace(t);
    const remote = join(w.root, 'remote.git');
    execFileSync('git', ['init', '--bare', '-b', 'main', remote], { stdio: 'ignore' });
    w.git('remote', 'add', 'origin', remote);
    mkdirSync(join(w.root, 'hooks'));
    const hook = join(w.root, 'hooks', 'pre-push');
    copyFileSync(join(ROOT, '.githooks', 'pre-push'), hook);
    chmodSync(hook, 0o755);
    w.write('scripts/scan-private-data.mjs', '');
    w.write('scripts/lib/private-data-patterns.mjs', '');
    copyFileSync(SCANNER, join(w.cwd, 'scripts', 'scan-private-data.mjs'));
    copyFileSync(join(ROOT, 'scripts', 'lib', 'private-data-patterns.mjs'), join(w.cwd, 'scripts', 'lib', 'private-data-patterns.mjs'));
    w.git('push', '-u', 'origin', 'main');
    w.git('switch', '-c', 'review');
    w.write('fixtures/import.csv', `email\n${NON_EXAMPLE}\n`);
    w.git('add', 'fixtures/import.csv');
    w.git('commit', '-m', 'Add import fixture');
    const blockedCommit = w.git('rev-parse', '--short=12', 'HEAD');
    w.git('rm', 'fixtures/import.csv');
    w.git('commit', '-m', 'Remove example');
    const range = w.scan(['--range', 'main..HEAD']);
    assert.equal(range.status, 1);
    assert.ok(range.stderr.includes(blockedCommit));
    assert.throws(() => w.git('push', 'origin', 'review'), /non-example-email/);
    assert.equal(w.git('ls-remote', '--heads', 'origin', 'review'), '');
    w.git('push', 'origin', 'main:refs/heads/clean-review');
    assert.match(w.git('ls-remote', '--heads', 'origin', 'clean-review'), /refs\/heads\/clean-review/);
});

test('a normal merge leaves inherited findings alone and flags content added in the merge', (t) => {
    const w = workspace(t);
    w.git('switch', '-c', 'side');
    w.write('fixtures/now-known.csv', `email\n${NON_EXAMPLE}\n`);
    w.git('add', 'fixtures/now-known.csv');
    w.git('commit', '-m', 'Existing fixture');
    w.git('switch', 'main');
    w.git('merge', '--no-ff', '--no-commit', 'side');
    w.write('fixtures/merge-only.csv', `email\n${NON_EXAMPLE}\n`);
    w.git('add', 'fixtures/merge-only.csv');
    w.git('commit', '-m', 'Merge fixture branch');
    const result = w.scan(['--range', 'side..HEAD']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /merge-only\.csv":2 \[non-example-email\]/);
    assert.doesNotMatch(result.stderr, /now-known/);
});

test('commit messages are scanned while conventional Git identity trailers remain usable', (t) => {
    const w = workspace(t);
    const base = w.git('rev-parse', 'HEAD');
    w.git('commit', '--allow-empty', '-m', 'Improve fixture', '-m', `Co-authored-by: Test Author <${NON_EXAMPLE}>`);
    assert.equal(w.scan(['--range', `${base}..HEAD`]).status, 0);
    w.git('commit', '--allow-empty', '-m', `Original request from ${NON_EXAMPLE}`);
    const result = w.scan(['--range', `${base}..HEAD`]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /commit message:1 \[non-example-email\]/);
    assert.ok(!result.stderr.includes(NON_EXAMPLE));
});

test('GitHub event text can be scanned from its file without printing its payload', (t) => {
    const w = workspace(t);
    w.write('event.json', JSON.stringify({ pull_request: { title: 'Update the import', body: `Sent by ${NON_EXAMPLE}` } }));
    const result = w.scan(['--pull-request', 'event.json'], { hosted: true });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /draft text:2 \[non-example-email\]/);
    assert.ok(!result.stderr.includes(NON_EXAMPLE));
});
