// @typecheck strict
'use strict';

/**
 * Every READ of the studio_apps table in the server's own code, as data: where it is, the SQL
 * statement it sits in, and how that statement narrows the apps it reads. The invisibility test of
 * the test twin (stores/studioApp/twinVisibility.test.js) asserts on this list.
 *
 * A twin is a row of studio_apps (`twin_of` set, `user_id` 'twin:<appId>', never published). A
 * read cannot see it when it narrows the apps it reads by one of:
 *   id             the app's own id, compared with a parameter (`id = $1`, `id = ANY($1)`, `a.id = ?`)
 *   owner          the owner (`user_id = $1`): nobody signs in as a twin's owner
 *   orgPublished   organisation plus publication: a twin is never published
 *   excluded       the statement says `twin_of IS NULL`
 * Anything else (a sweep over every app, a join through another table's rows, a count) is
 * `open`: the test asks for `twin_of IS NULL` in it, or a reason next to the test. Only the text
 * from the table onwards narrows (its WHERE and ON clauses): a column in the SELECT list narrows
 * nothing.
 *
 * The table can also be named as a value: `orgCount('studio_apps')` hands the name to a function
 * that builds the statement. Such a call is a site of its own (its line), `excluded` when that line
 * says `twin_of IS NULL`, else `open`. `to_regclass('studio_apps')` asks whether the table exists
 * and reads no row.
 *
 * A statement is the string literal the table name sits in, together with the literals that
 * follow it in the same expression (joined by `+`, `,` or nothing but white space), so a query
 * written over several strings is read as one. Its `key` is the file and a hash of the statement
 * with its white space folded: a changed statement is a new site.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const SERVER = path.join(__dirname, '..');
const TABLE_RE = /\b(?:from|join)\s+studio_apps(?![\w])/gi;
// The table name handed to a function as its first argument: the function builds the statement.
const NAMED_RE = /\b([a-z_$][\w$]*)\(\s*(['"`])studio_apps\2/gi;
const NOT_A_READ = new Set(['to_regclass']);
const NOT_ALIAS = new Set(['where', 'join', 'left', 'right', 'inner', 'outer', 'full', 'cross', 'natural', 'on', 'order', 'group', 'limit',
    'set', 'values', 'for', 'union', 'using', 'returning', 'having', 'window', 'offset', 'fetch', 'except', 'intersect', 'as']);

/**
 * The server's own source files: tracked, not tests, not test utilities, not vendored.
 * @returns {string[]}
 */
function sourceFiles() {
    const out = execFileSync('git', ['ls-files', '--', '*.js', '*.mts', '*.cjs', '*.ts'], { cwd: SERVER, encoding: 'utf8' });
    return out.split('\n').filter((f) => f && !/\.test\.|\.testkit\.|^testUtils\/|^vendor\/|^node_modules\//.test(f) && !f.endsWith('.d.ts'));
}

const QUOTES = ['`', "'", '"'];

/**
 * Start and end (exclusive of the quotes) of the string literal around `at`, or null. A quote
 * before `at` whose literal closes before it (a `'{}'` inside a template) is passed over.
 * @param {string} text
 * @param {number} at
 * @returns {{ start: number, end: number, quote: string } | null}
 */
function literalAround(text, at) {
    for (let i = at; i >= 0; i -= 1) {
        const ch = text[i];
        if (!QUOTES.includes(ch) || text[i - 1] === '\\') continue;
        const end = closingQuote(text, i);
        if (end > at) return { start: i + 1, end, quote: ch };
    }
    return null;
}

/**
 * The index of the quote that closes the literal opened at `open`; a template's `${…}` is skipped.
 * @param {string} text
 * @param {number} open
 * @returns {number}
 */
function closingQuote(text, open) {
    const q = text[open];
    let depth = 0;
    for (let i = open + 1; i < text.length; i += 1) {
        const ch = text[i];
        if (ch === '\\') { i += 1; continue; }
        if (q === '`' && ch === '$' && text[i + 1] === '{') { depth += 1; i += 1; continue; }
        if (q === '`' && depth > 0 && ch === '}') { depth -= 1; continue; }
        if (ch === q && depth === 0) return i;
        if (q !== '`' && ch === '\n') return -1;
    }
    return -1;
}

/**
 * The literals that follow `end` in the same expression (separated by `+`, `,`, white space).
 * @param {string} text
 * @param {number} end
 * @returns {string}
 */
function followingLiterals(text, end) {
    /** @type {string[]} */
    const parts = [];
    let i = end + 1;
    for (let n = 0; n < 6; n += 1) {
        while (i < text.length && (text[i].trim() === '' || text[i] === '+' || text[i] === ',')) i += 1;
        if (!QUOTES.includes(text[i])) break;
        const close = closingQuote(text, i);
        if (close < 0) break;
        parts.push(text.slice(i + 1, close));
        i = close + 1;
    }
    return parts.join(' ');
}

const fold = (/** @type {string} */ s) => s.replace(/\s+/g, ' ').trim();

/**
 * The alias the statement gives studio_apps after the occurrence at `at`, or '' for none.
 * @param {string} statement
 * @param {number} at
 * @returns {string}
 */
function aliasAfter(statement, at) {
    const m = /^\s*(?:as\s+)?([a-z_][a-z0-9_]*)/i.exec(statement.slice(at));
    if (!m) return '';
    const word = m[1].toLowerCase();
    return NOT_ALIAS.has(word) ? '' : word;
}

const esc = (/** @type {string} */ s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * How a statement narrows the studio_apps rows it reads (see the header).
 * @param {string} statement
 * @param {string} alias
 * @returns {'id' | 'owner' | 'orgPublished' | 'excluded' | 'open'}
 */
function classify(statement, alias) {
    const whole = statement.toLowerCase();
    // What narrows is what comes after the table (its WHERE and ON): the SELECT list narrows nothing.
    const from = whole.search(/\b(?:from|join)\s+studio_apps(?![\w])/);
    const s = from >= 0 ? whole.slice(from) : whole;
    if (/\btwin_of\s+is\s+null\b/.test(s)) return 'excluded';
    const col = (/** @type {string} */ name) => (alias ? `(?:\\b${esc(alias)}\\.|(?<![.\\w]))${name}` : `(?<![.\\w])${name}`);
    const param = '(?:\\$\\d+|\\?|any\\s*\\(\\s*(?:\\$\\d+|\\?))';
    if (new RegExp(`${col('id')}\\s*(?:=\\s*${param}|in\\s*\\(\\s*(?:\\$\\d+|\\?))`).test(s)) return 'id';
    // The twin of one given app: read on purpose, by that app's id.
    if (new RegExp(`${col('twin_of')}\\s*=\\s*${param}`).test(s)) return 'id';
    if (new RegExp(`${col('user_id')}\\s*=\\s*${param}`).test(s)) return 'owner';
    if (new RegExp(col('is_published')).test(s) && new RegExp(col('organization_id')).test(s)) return 'orgPublished';
    return 'open';
}

/**
 * Every read site: { key, file, line, statement, alias, how }. `key` is `<file>#<hash>`; two reads
 * in one statement are one site.
 * @returns {ReadSite[]}
 */
function studioAppsReads() {
    /** @type {Map<string, ReadSite>} */
    const sites = new Map();
    for (const file of sourceFiles()) {
        const text = fs.readFileSync(path.join(SERVER, file), 'utf8');
        if (!/studio_apps/i.test(text)) continue;
        TABLE_RE.lastIndex = 0;
        let m;
        while ((m = TABLE_RE.exec(text))) {
            const lit = literalAround(text, m.index);
            // Never dropped: a read outside a literal this reader understands is its line, and open.
            const lineEnd = text.indexOf('\n', m.index);
            const statement = lit
                ? fold(`${text.slice(lit.start, lit.end)} ${followingLiterals(text, lit.end)}`)
                : fold(text.slice(text.lastIndexOf('\n', m.index) + 1, lineEnd < 0 ? text.length : lineEnd));
            const at = statement.toLowerCase().indexOf('studio_apps', Math.max(0, statement.toLowerCase().indexOf(fold(m[0]).toLowerCase())));
            const alias = aliasAfter(statement, at + 'studio_apps'.length);
            const hash = crypto.createHash('sha256').update(statement).digest('hex').slice(0, 12);
            const key = `${file}#${hash}`;
            if (sites.has(key)) continue;
            const line = text.slice(0, m.index).split('\n').length;
            sites.set(key, { key, file, line, statement, alias, how: lit ? classify(statement, alias) : 'open' });
        }
        for (const site of namedReads(file, text)) if (!sites.has(site.key)) sites.set(site.key, site);
    }
    return [...sites.values()].sort((a, b) => a.key.localeCompare(b.key));
}

/**
 * The calls that hand the table's name to a function building the statement (see the header).
 * @param {string} file
 * @param {string} text
 * @returns {ReadSite[]}
 */
function namedReads(file, text) {
    /** @type {ReadSite[]} */
    const out = [];
    NAMED_RE.lastIndex = 0;
    let m;
    while ((m = NAMED_RE.exec(text))) {
        if (NOT_A_READ.has(m[1].toLowerCase())) continue;
        const start = text.lastIndexOf('\n', m.index) + 1;
        const end = text.indexOf('\n', m.index);
        const statement = fold(text.slice(start, end < 0 ? text.length : end));
        if (/^(?:\*|\/\/|\/\*)/.test(statement)) continue;
        const hash = crypto.createHash('sha256').update(statement).digest('hex').slice(0, 12);
        const how = /\btwin_of\s+is\s+null\b/i.test(statement) ? 'excluded' : 'open';
        out.push({ key: `${file}#${hash}`, file, line: text.slice(0, m.index).split('\n').length, statement, alias: '', how });
    }
    return out;
}

/** @typedef {{ key: string, file: string, line: number, statement: string, alias: string, how: ReturnType<typeof classify> }} ReadSite */

module.exports = { studioAppsReads, classify };
