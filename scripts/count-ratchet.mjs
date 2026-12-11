#!/usr/bin/env node
/**
 * Count ratchets — for the metrics that are a pattern in the source.
 *
 * Same contract as scripts/ts-ratchet.mjs: each package commits the count it
 * may still carry (<package>/.<metric>-ratchet.json), CI fails when a change
 * raises it, and `--update` lowers it after a conversion. It never raises the
 * count. The conversions take months; the ratchet is what stops the number
 * drifting back up in the meantime. It did drift: between the measurement in
 * the plan and the day this gate landed, inline styles went from 10,889 to
 * 10,933 and files using fireEvent from 511 to 515. The four metrics added
 * for phase 6 drifted the same way before they had a gate: files mocking
 * through the module cache went from 589 to 824, files pairing authFetch with
 * useEffect from 171 to 236.
 *
 * Metrics (a pattern metric counts matches; a file metric counts files):
 *   inline-style      `style={{ … }}` objects. The target is a Tailwind class
 *                     on the theme variable (`text-[var(--x)]`,
 *                     `bg-[var(--x)]`), of which the tree already carries
 *                     thousands.
 *   fire-event        fireEvent calls that have a userEvent equivalent: click,
 *                     dblClick, change, input and the four hover events. The
 *                     low-level ones — keyDown, mouseDown, drag*, scroll — are
 *                     NOT counted: userEvent has nothing that replaces them,
 *                     so they may stay. A `change` on a range input is counted
 *                     but cannot be converted either; there are four, so the
 *                     floor of this metric is not quite zero.
 *   module-mock       test files that stub a dependency by reaching into the
 *                     module system: `require.cache`, `Module._load`,
 *                     `_resolveFilename`, or a call to a server/testUtils helper
 *                     that does the same for them (MODULE_MOCK_HELPERS: mockModule,
 *                     installResolveStub, preloadStubs, ...). Moving a test from the
 *                     raw patch to a helper does not lower the count; only
 *                     injecting through the module's init()/factory seam does
 *                     (phase 2, point 6). In agent-hub and mobile the module
 *                     system is the test runner's: a test file calling
 *                     `vi.mock(`, `vi.doMock(`, `jest.mock(` or `jest.doMock(`
 *                     counts the same way (`vi.mocked(` is a type helper, not a
 *                     mock). The target there is a prop, a context provider or
 *                     a msw handler instead of swapping the module.
 *   authfetch-outside-api  non-test files outside src/api/ that call
 *                     authFetch or apiFetch (its typed form in
 *                     api/typedRequest.ts) themselves (utils/helpers.js, where it is
 *                     defined, not counted). The target is the same one
 *                     url-outside-api names: a checked call through
 *                     api/typedRequest.ts (apiJson, apiRequest) or a reader in
 *                     api/queries/ built on it; an unchecked call written by
 *                     hand elsewhere is one more copy of the error handling.
 *   url-outside-api   non-test files outside src/api/ that build a request
 *                     URL by hand (`${API_BASE}/…` in a template, or
 *                     `API_BASE + '/…'`) or call mutate()/request() from
 *                     api/mutate.ts with a URL of their own. The target is a
 *                     call through api/typedRequest.ts (apiJson, apiRequest,
 *                     apiFetch, apiUrl), whose key is an operation of the
 *                     server's contract (api/apiTypes.generated.ts), or an
 *                     api/ helper built on it.
 *   authfetch-effect  non-test files that name authFetch or apiFetch AND use useEffect:
 *                     a fetch wired by hand into a component's lifecycle. The
 *                     target is useQuery/useMutation in src/api/queries/.
 *   big-file          source files longer than the package's limit (400 lines
 *                     in agent-hub, 800 in server), in physical lines like
 *                     `wc -l`. Tests, i18n dictionaries, generated files,
 *                     demo fixtures and content templates do not count: their
 *                     length is data, not structure.
 *   line-ref          comment lines that point at a line number (`L353`,
 *                     `file.js#L3922`). The comment policy: name a symbol,
 *                     never a position — every one of these had gone stale.
 *   history-comments  comment lines in non-test server source (migrations
 *                     excluded) that narrate history instead of stating the
 *                     why: "used to", "was never", "no longer", "previously",
 *                     "before this", "round 5", "PR #312", "#287", "issue 12".
 *                     Say what holds now and what breaks if it is changed;
 *                     who changed what when belongs in the commit message.
 *   status-5xx        `.status(5xx)` calls with a literal 5xx status in non-test
 *                     code: a route that answers a server failure by hand. The
 *                     convention is to throw an HttpError (or next(err)) and
 *                     let core/http/terminalErrorHandler.js answer with a
 *                     correlation id. The eslint rule already forbids echoing
 *                     err.message in these; this metric counts all of them, so
 *                     the hand-written 5xx responses can only go down.
 *   error-echo        `.json({ error: <x>.message })` in non-test code: an
 *                     error's own message handed to the client by hand. The
 *                     convention is to throw an HttpError (a message written for
 *                     the caller) or let core/http/terminalErrorHandler.js answer;
 *                     an internal message (driver, SQL, upstream API) must not
 *                     reach the client.
 *   explicit-any      `: any`, `as any` and `<any>` in non-test TypeScript: a
 *                     value the compiler stops checking. The target is a real
 *                     type, `unknown` plus narrowing, or a generic.
 *   jsdoc-loose-type  a server JSDoc type that is exactly `{any}`, `{*}`, `{Function}`, `{Object}`
 *                     or `{object}`: a value the compiler stops checking, written in a comment.
 *   eslint-disable    `eslint-disable`, `eslint-disable-next-line` and
 *                     `eslint-disable-line` comments in non-test code: a rule
 *                     switched off where it fires. The target is to fix the code
 *                     or, for a rule that is wrong for the whole file or folder,
 *                     to change the config with a reason.
 *   as-unknown-as     `as unknown as T` double casts in non-test code: a
 *                     conversion the compiler would refuse. The target is a
 *                     type guard or a correct type at the source.
 *   log-user-content  a server log call (log.*, console.*, or a bestEffort/
 *                     fallback label) whose arguments carry personal data or
 *                     user content: an e-mail address, a person's name
 *                     (`user.name`, displayName, first/last name, username), a
 *                     phone number, an IP, a user agent, a subject, a body, a
 *                     prompt, a file name or message text. Read off the code
 *                     (strings and comments blanked), by the name of the value:
 *                     `.length` of one, a yes/no (`!!email`), a condition, an
 *                     object key and anything passed through log.textForLog()/
 *                     log.nameForLog() are fine. Operator CLIs (scripts/) print
 *                     to a terminal and are not counted. Personal data does not
 *                     go into logs (CLAUDE.md, privacy). The target is metadata:
 *                     a length, a count, a MIME type, an id, a correlation id.
 *   sse-head          a `text/event-stream` head written by hand outside
 *                     core/http/ (an object-literal or setHeader
 *                     Content-Type, or res.type()), in non-test code. The
 *                     convention is openSse() from core/http/sseHelpers.js:
 *                     the head, the guarded send, the client-stop signal and
 *                     the keep-alive in one call, so a route cannot forget
 *                     one of them. Reading the header (boot/requestTiming.js)
 *                     or asking for it (an Accept header) is not counted.
 *   local-zod-helper  top-level declarations in routes/ and auth/ (non-test)
 *                     named after a helper of core/http/schemaParts.js
 *                     (worded, bodyOf, queryOf, choice, flag, wholeNumber,
 *                     idList, closedObject, orEmpty): a route re-declaring
 *                     the shared zod pieces. The ones left differ in
 *                     wording or defaults from the shared helper, so they
 *                     stay until someone words them the shared way.
 *   dutch-comment     files with at least one comment line in Dutch (two
 *                     distinct Dutch function words on one comment line). The
 *                     comment policy is English in code; Dutch belongs in the
 *                     i18n dictionaries, which are not scanned.
 *   import-zones      non-test files that import against the agent-hub layer
 *                     direction: src/api/** or src/hooks/** importing from
 *                     src/components/** or src/pages/**, and src/components/**
 *                     importing from src/pages/**. Relative and `@/` imports
 *                     are resolved against src/; a file counts once however
 *                     many of its imports point the wrong way. Tests are not
 *                     counted: rendering a page from a test is not a
 *                     dependency of the product. The target is moving the
 *                     shared piece down (into api/, hooks/ or components/),
 *                     then an eslint no-restricted-paths rule once at zero.
 *   unchecked-mutation  non-test calls of authFetch with a literal POST, PUT,
 *                     PATCH or DELETE method, or of apiFetch with a key of one
 *                     of those methods, whose Response nobody checks: neither
 *                     throws on 4xx/5xx, so a caller that
 *                     neither reads `.ok`/`.status` nor hands the Response on
 *                     shows success when the server refused. A call counts as
 *                     checked when it is returned (the caller owns it) or
 *                     passed straight to a function; when the name it lands in
 *                     (directly, through a ternary or a `Promise.all`
 *                     destructuring) is read in the next 25 lines as
 *                     `.ok`/`.status`, passed to a function, or parsed and
 *                     branched on as `.error`/`.success`/`.ok`; or when a
 *                     `.then` reading `.ok`/`.status` follows it. The target
 *                     is `mutate()` from src/api/mutate.ts, which throws an
 *                     ApiError carrying the server's error text.
 *   inline-pglite     server test files that build their own node-postgres
 *                     adapter over a PGlite (an adapt/rawQuery function, a
 *                     rowCount mapping, a db.pool swap). The shared ones are
 *                     testUtils/pglitePool.js (`usePglitePool()`,
 *                     `pgliteQuery(pg)`) and testUtils/pgliteDb.js
 *                     (`pgliteDb()`, `dbFacade()`); testUtils/ itself is not
 *                     counted.
 *   empty-catch       catch clauses (non-test) whose block is empty or holds
 *                     only comments: a failure swallowed without a trace. A
 *                     promise `.catch(() => {})` is a call, not a clause, and
 *                     is not counted. Measured in server and agent-hub.
 *   swallowed-error  server catches that leave no trace above debug level: a catch
 *                     clause whose only statement is `log.debug(...)`, an empty
 *                     catch, and a promise `.catch(() => null|undefined|{}|[])`
 *                     (or an empty function). Parse-or-default on the filesystem
 *                     or a body (`fs.promises.stat(p).catch(() => null)`,
 *                     `res.json().catch(() => null)`) is not counted. The AST
 *                     predicate lives in scripts/catch-classify.mjs, which also
 *                     buckets the sites and rewrites them. The convention is
 *                     bestEffort() / fallback() from utils/bestEffort.js (a counter
 *                     plus a rate-limited warn) or isMissingTable() from
 *                     utils/isMissingTable.js, so only the expected error is swallowed.
 *   admin-id-literal  server code (non-test) comparing a user id or username
 *                     to the literal 'admin': the built-in platform-operator
 *                     account written out by hand, with no name for why it is
 *                     special. The convention is isPlatformOperator() from
 *                     auth/platformOperator.js, the one file allowed to hold it.
 *                     `role === 'admin'` (any super admin) is another question
 *                     and is not counted; neither are comment lines.
 *   rollback-in-store a ROLLBACK written into a query string in stores/
 *                     (non-test): a hand-rolled BEGIN/COMMIT/ROLLBACK. The
 *                     convention is db.withTransaction() from server/db.js,
 *                     which owns the commit, the rollback and the release.
 *                     `ROLLBACK TO SAVEPOINT` is a step inside a transaction
 *                     and is not counted.
 *   store-write-tx    functions in stores/ (tests and testkits left out) that
 *                     write two or more tables in separate statements with no
 *                     transaction around them and no caller's client: a failure
 *                     after the first write leaves it behind. Read off the
 *                     syntax tree by scripts/store-write-tx.mjs (its header has
 *                     the rules; its CLI lists the functions). A function that is
 *                     stepwise on purpose carries a `// stepwise: <why>` line.
 *   db-in-routes      imports of server/db.js from routes/ (non-test), in any
 *                     relative spelling (`../db`, `../../db.js`, ...): a route
 *                     running its own SQL. The target is a store or a core
 *                     service between the route and the database.
 *   plain-error-in-routes
 *                     `throw new Error(...)` in routes/ (tests and testkits
 *                     left out) outside a try block of the same function: an error that ends at the terminal handler
 *                     as a generic 500. A caller's mistake is an HttpError 4xx
 *                     with a sentence for the client, an upstream or missing
 *                     service a 502/503; a plain Error is left for a real bug.
 *                     A throw a local try catches (a fallback, an OAuth popup
 *                     page) is not counted; one in a nested function body is.
 *   routes-http-free  files under routes/ (tests and testkits left out, .mts
 *                     and .mjs included) that neither name `req` / `res` in
 *                     their code nor register a route (`Router(`, or a
 *                     `.get('/…'` / `.post('/…'` / `.use('/…'` call with a path
 *                     literal): domain code that composes features and was
 *                     filed under the HTTP layer because only routes/ may
 *                     combine features. Its home is the application layer,
 *                     server/usecases/ (see server/layering.test.js). A
 *                     request schema module (`…Schema.js`, `…Schemas.js`,
 *                     `…SchemaParts.js`, `…Body.js`) is not counted: the zod
 *                     shape of a request body is the parse step of the HTTP
 *                     adapter and stays next to its route.
 *   deep-imports      import specifiers in agent-hub/src that climb three or more
 *                     levels (`../../../utils/helpers`) and that the `@/` alias
 *                     (agent-hub/src) can spell instead: import and export-from,
 *                     dynamic import(), require(), `import()` types and vi.mock /
 *                     jest.mock and friends, found with the TypeScript parser, so a
 *                     path in a comment or in test data is not counted. A specifier
 *                     that leaves src/ (`../../../../server/…`) stays relative, and so do
 *                     the files listed in scripts/deep-imports.exclude.json and the
 *                     mirror sources/targets of scripts/shared-mirror.manifest.json
 *                     (mobile runs or copies those, where `@/` means mobile/src). The
 *                     codemod is `node scripts/deep-imports.mjs` (same module, same rules).
 *   long-function     functions whose body spans more than 200 lines (from the
 *                     line of `{` to the line of `}`), in server and agent-hub
 *                     non-test files. A brace-depth scanner, no parser: it
 *                     blanks comments, strings, template text (keeping `${…}`
 *                     as code) and regex literals, then a `{` opens a function
 *                     when it follows `=>`, or a `)` (optionally with a
 *                     TypeScript return type) whose `(` is not after if/for/
 *                     while/switch/catch/with. Its limits, all deterministic:
 *                     a quoted string ends at its line end, so an apostrophe
 *                     in JSX text blanks the rest of that line only; a regex
 *                     literal is told from a division by the character before
 *                     the `/`, so `if (x) /re/.test(y)` is misread; braces in
 *                     JSX text count as code; a function nested inside a long
 *                     function counts on its own when it is long too.
 *   sql-text-test     server test files that assert on SQL text and never run it:
 *                     an assert/expect call whose arguments hold a SQL shape
 *                     (`INSERT INTO`, `FROM users`, `ON CONFLICT`, `WHERE x`,
 *                     `col = $1`, `ORDER BY`, ...) in a file that touches no
 *                     database engine (PGlite, better-sqlite3 and their
 *                     testUtils helpers). Such a test passes a syntax error or a
 *                     misspelt column and fails an equivalent rewrite. The
 *                     target is the store's public functions against
 *                     testUtils/pglitePool.js or pgliteDb.js, asserting what the
 *                     database holds or returns afterwards.
 *   unnamed-rate-limit  calls of perUserRateLimit( in server (non-test) whose
 *                     options carry no `name`. Such a limiter counts in the
 *                     memory of one process, so with N replicas a user gets
 *                     N times the documented limit; a named one counts in
 *                     Redis, once for the whole installation
 *                     (server/utils/perUserRateLimit.js). A call that passes
 *                     its options as a variable counts too: the name cannot
 *                     be read off it. Naming an existing limiter changes
 *                     what a multi-replica installation with Redis allows
 *                     (N x max becomes max), so it is a behaviour change to
 *                     announce, not a refactor.
 *   bespoke-filter-search  agent-hub non-test files outside src/ui/ that draw a
 *                     list's search box or filter chip by hand instead of the
 *                     kit's (ui/fields SearchField, ui/FilterChip, ui/FilterTabs):
 *                     each `type="search"` written there, and each `aria-pressed`
 *                     toggle with `rounded-full` within its 400 characters (a pill
 *                     drawn by hand). A member saw four filter looks and three
 *                     search boxes; this count keeps them from coming back. Some
 *                     hits are a pill that is not a list filter (a reaction, a
 *                     format toggle): the count only has to go down.
 *
 * Usage:
 *   node scripts/count-ratchet.mjs <metric> <package>            gate
 *   node scripts/count-ratchet.mjs <metric> <package> --update   lower the budget
 *   node scripts/count-ratchet.mjs <metric> <package> --list     per-file counts, highest first
 *
 * Every metric scans <package>/src when the package has one, and the package
 * directory itself when it does not (server/).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const TEST_FILE = /\.test\.[jt]sx?$/;

// The testUtils helpers that write require.cache or hook Module._resolveFilename
// on the test's behalf (server/testUtils/). A test calling one of them mocks
// through the module system exactly as one writing require.cache by hand does.
// A new testUtils helper that does so belongs in this list; the ratchet's own
// test keeps it in step with the helpers actually present.
const MODULE_MOCK_HELPERS = [
    'mockModule', 'stubRequire', 'installResolveStub', 'preloadStubs', 'evictModule',
    'serverStubber', 'installAiStepHarness', 'installAiAnswerCacheKit',
    'installRunnerIdentityStubs', 'installCrudRouteStubs', 'createBuilderStream', 'usePgliteLadder',
    'installAttachmentPipeline',
];
const MODULE_MOCK_PATTERN = new RegExp(
    `require\\.cache|Module\\._load|_resolveFilename|(?<![\\w$.])(?:${MODULE_MOCK_HELPERS.join('|')})\\s*\\(`
    // The test runners' module registry (vitest in agent-hub, jest in mobile).
    + '|(?<![\\w$.])(?:vi|jest)\\s*\\.\\s*(?:mock|doMock)\\s*\\(',
);

/** Physical lines, as `wc -l` counts them — the unit the plan measured in. */
const lineCount = (text) => (text.match(/\n/g) || []).length + (text.endsWith('\n') || text === '' ? 0 : 1);

const BIG_FILE_LIMIT = { 'agent-hub': 400, server: 800 };
const BIG_FILE_EXEMPT = /(^|\/)(i18n|generated|templates|fixtures)\/|\.generated\.|^scripts\/content\/|^types\/rows\.d\.ts$/;

const LINE_REF = /#L\d+|\b(?:at|on|see|zie|near|line)\s+~?L\d{2,}|\(L\d{2,}\)/i;
const HISTORY_COMMENT = /\b(?:used to|was never|no longer|previously|before this|round [0-9]|PR #?[0-9]{2,}|#[0-9]{3}\b|issue #?[0-9]+)/i;
const COMMENT_LINE = /^\s*(?:\/\/|\/?\*)/;
const DUTCH_WORD = /\b(?:het|een|niet|wordt|worden|zijn|maar|ook|deze|dit|naar|wanneer|omdat|zodat|alleen|nog|geen|hier|daar|dan|moet)\b/gi;

const countMatches = (pattern) => (text) => (text.match(pattern) || []).length;

// Import direction in agent-hub: each zone may import from the zones listed
// after it, never from those before it.
const ZONE_OF = (rel) => rel.split('/')[0];
const FORBIDDEN_ZONES = {
    api: new Set(['components', 'pages']),
    hooks: new Set(['components', 'pages']),
    components: new Set(['pages']),
};
// `from '…'` (import and re-export), `import '…'`, `import('…')`, `require('…')`.
const IMPORT_SPEC = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)(['"])([^'"\n]+)\1/g;

/** The src-relative path an import points at, or null for a package or a path outside src. */
function resolveImport(spec, fromRel) {
    let target;
    if (spec.startsWith('@/')) target = spec.slice(2);
    else if (spec.startsWith('./') || spec.startsWith('../')) target = path.posix.normalize(path.posix.join(path.posix.dirname(fromRel), spec));
    else return null;
    return target.startsWith('../') ? null : target;
}

// url-outside-api: a URL built from API_BASE (an identifier the blanked code still
// holds, so a comment or a plain string does not count), or a call of the
// mutate()/request() that api/mutate.ts exports, under whatever local name.
const API_BASE_URL = /\$\{\s*API_BASE\s*\}\/|\bAPI_BASE\s*\+\s*['"`]\//g;
const MUTATE_IMPORT = /import\s*\{([^}]*)\}\s*from\s*['"][^'"]*\bapi\/mutate(?:\.[jt]s)?['"]/g;

function buildsUrlOutsideApi(text) {
    const code = blankNonCode(text);
    for (const m of text.matchAll(API_BASE_URL)) {
        const at = m.index + m[0].indexOf('API_BASE');
        if (code.startsWith('API_BASE', at)) return 1;
    }
    const names = [];
    for (const m of text.matchAll(MUTATE_IMPORT)) {
        if (!code.startsWith('import', m.index)) continue;
        for (const part of m[1].split(',')) {
            const [imported, local] = part.trim().replace(/^type\s+/, '').split(/\s+as\s+/);
            if (imported === 'mutate' || imported === 'request') names.push(local || imported);
        }
    }
    return names.some((n) => new RegExp(`(?<![\\w.$])${n}\\s*\\(`).test(code)) ? 1 : 0;
}

// unchecked-mutation: a non-GET authFetch whose Response is never looked at.
// apiFetch (api/typedRequest.ts) is the same unchecked transport under a typed
// key; its method is the key's first word: `apiFetch('DELETE /api/x/{id}', …)`.
const MUTATION_METHOD = /\bmethod\s*:\s*(['"`])(?:POST|PUT|PATCH|DELETE)\1/i;
const MUTATION_KEY = /^\(\s*(['"`])(?:POST|PUT|PATCH|DELETE) /;
const AUTHFETCH_CALL = /(?<![\w.$])(?:authFetch|apiFetch)\s*\(/g;
const UNCHECKED_CALL = /(?<![\w.$])(?:authFetch|apiFetch)\s*\(/;
const UNCHECKED_NAME = /\b(?:authFetch|apiFetch)\b/;
const CHECK_WINDOW_LINES = 25;

/** Index just past the `)` closing the call whose `(` sits at `open`, or -1. */
function closeParen(text, open) {
    let depth = 0;
    for (let i = open; i < text.length; i++) {
        const c = text[i];
        if (c === '(') depth++;
        else if (c === ')' && --depth === 0) return i + 1;
    }
    return -1;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The names a call's Response lands in: `const res = await authFetch(`, the
 * branch of a ternary assignment, or an element of `const [a, b] = await Promise.all([`. */
function responseNames(text, callIndex, before) {
    const direct = before.match(/(?:\b(?:const|let|var)\s+)?([A-Za-z_$][\w$]*)(?:\s*:\s*[\w$.<>[\]| ]+?)?\s*=\s*(?:await\s+)?$/);
    if (direct) return [direct[1]];
    const back = text.slice(Math.max(0, callIndex - 1200), callIndex).split('\n').slice(-16).join('\n');
    if (/[?:]\s*(?:await\s+)?$/.test(before)) {
        const ternary = back.match(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=[^;]*$/);
        if (ternary) return [ternary[1]];
    }
    if (/(?:^\s*|[[,]\s*)$/.test(before)) {
        const all = back.match(/\b(?:const|let|var)\s+\[([^\]]+)\]\s*=\s*await\s+Promise\.all\s*\(\s*\[[^;]*$/);
        if (all) return all[1].split(',').map((n) => n.trim()).filter((n) => /^[A-Za-z_$][\w$]*$/.test(n));
    }
    return [];
}

/** True when `after` reads the Response: `.ok`/`.status`, hands it to a function,
 * or parses it and branches on the body's `error`/`success`. */
function responseRead(after, names) {
    return names.some((raw) => {
        const name = escapeRe(raw);
        if (new RegExp(`\\b${name}\\s*\\??\\.\\s*(?:ok|status)\\b|[(,]\\s*${name}\\s*[),]`).test(after)) return true;
        return new RegExp(`\\b${name}\\.json\\(`).test(after) && /(?<!\b(?:console|toast|log|logger))\.(?:error|success|ok)\b/.test(after);
    });
}

function countUncheckedMutations(text) {
    let n = 0;
    for (const m of text.matchAll(AUTHFETCH_CALL)) {
        const open = m.index + m[0].length - 1;
        const end = closeParen(text, open);
        if (end < 0) continue;
        const args = text.slice(open, end);
        if (!MUTATION_METHOD.test(args) && !MUTATION_KEY.test(args)) continue;
        const lineStart = text.lastIndexOf('\n', m.index) + 1;
        const before = text.slice(lineStart, m.index);
        // Returned: the caller receives the Response and owns the check.
        if (/(?:\breturn|=>)\s*(?:await\s+)?$/.test(before)) continue;
        // Handed straight to a reader: `readJson(await authFetch(…))`.
        if (/[\w$]\s*\(\s*(?:await\s+)?$/.test(before)) continue;
        const after = text.slice(end).split('\n').slice(0, CHECK_WINDOW_LINES).join('\n');
        if (/^\s*\.then\s*\(/.test(after)) {
            if (!/\.(?:ok|status)\b/.test(after)) n++;
            continue;
        }
        if (/\{[^}]*\b(?:ok|status)\b[^}]*\}\s*=\s*(?:await\s+)?$/.test(before)) continue;
        if (responseRead(after, responseNames(text, m.index, before))) continue;
        n++;
    }
    return n;
}

// log-user-content: a log call (log/logger/console, or a bestEffort/fallback label)
// whose arguments carry a personal value or user content.
const LOG_CALL = /(?<![\w$.])(?:(?:log|logger|console)\s*\.\s*(?:debug|info|warn|error|log|trace)|bestEffort|fallback)\s*\(/g;
// Values that are personal data or user content in their own right, by the name
// of the last property or variable that holds them.
const PERSONAL_NAME = /^(?:[\w$]*(?:email|Email|EMAIL)s?|e_?mail|phone|phoneNumber|mobile|ip|clientIp|ipAddress|remoteAddress|userAgent|user_agent|username|userName|fullName|firstName|lastName|subject|body|prompt|[\w$]*(?:[fF]ileName|[fF]ilename)|originalname|originalName|userMessage|messageText)$/;
// A `displayName` is a person's unless it hangs off a model, voice or tool (`bestWhisper.displayName`).
const NOT_A_PERSON = /model|whisper|voice|provider|tool|deployment|agent|connector/i;
// `.name` is personal on a person or on a user's file, not on a tool, a provider or a step.
const NAMED_HOLDER = /^(?:user|users|u|member|owner|requester|recipient|sender|author|contact|signer|person|profile|account|att|attachment|file|upload)$/;
// A personal value passed through one of these stays a value; `.length`/`.size` does not.
const TRANSFORM = new Set(['toLowerCase', 'toUpperCase', 'trim', 'slice', 'substring', 'substr', 'split', 'join', 'toString', 'replace', 'replaceAll', 'padEnd', 'padStart', 'map', 'filter', 'at', 'pop', 'shift']);
// The log-safe stand-ins (telemetry/logSafe.js: nameForLog, textForLog; mailboxLogRef; a redact helper):
// whatever they are handed is what they exist to hide.
const SAFE_WRAPPER = /(?<![\w$])[\w$]*(?:ForLog|LogRef|[rR]edact[\w$]*)\s*\(/g;
const IDENT_CHAIN = /(?<![\w$.])[A-Za-z_$][\w$]*(?:\s*\??\.\s*[A-Za-z_$][\w$]*)*/g;

/** The args of a log call, with every safe wrapper's own arguments blanked. */
function withoutSafeWrappers(args) {
    let out = args;
    for (const m of [...args.matchAll(SAFE_WRAPPER)].reverse()) {
        const open = m.index + m[0].length - 1;
        const end = closeParen(out, open);
        if (end > 0) out = out.slice(0, open + 1) + ' '.repeat(end - open - 2) + out.slice(end - 1);
    }
    return out;
}

/** True when `args` (code, strings blanked) hands a personal value to the log. */
function carriesPersonal(args) {
    for (const m of args.matchAll(IDENT_CHAIN)) {
        const segs = m[0].split(/\s*\??\.\s*/);
        const after = args.slice(m.index + m[0].length);
        for (let i = 0; i < segs.length; i++) {
            const personal = PERSONAL_NAME.test(segs[i])
                || (segs[i] === 'name' && i > 0 && NAMED_HOLDER.test(segs[i - 1]))
                || (segs[i] === 'displayName' && !(i > 0 && NOT_A_PERSON.test(segs[i - 1])));
            if (!personal) continue;
            const rest = segs.slice(i + 1);
            if (rest.length === 0) {
                const before = args.slice(0, m.index);
                // Not the value: a function of that name, an object key (`{ email: x }`), a
                // yes/no (`!!email`) or a condition (`email ? 'set' : 'none'`).
                if (/^\s*\(/.test(after) || (/^\s*:/.test(after) && /[{,]\s*$/.test(before))
                    || /!\s*$/.test(before) || /^\s*\?(?![.?])/.test(after)) continue;
                return true;
            }
            // `.length` / `.size` is metadata; another property is a different value (`body.status`);
            // a transform (`.toLowerCase()`, `.slice(0, 80)`) still carries the value.
            if (TRANSFORM.has(rest[0]) && (rest.length > 1 || /^\s*\(/.test(after))) return true;
        }
    }
    return false;
}

function countLogPersonal(text) {
    const code = blankNonCode(text);
    let n = 0;
    for (const m of code.matchAll(LOG_CALL)) {
        const open = m.index + m[0].length - 1;
        const end = closeParen(code, open);
        if (end < 0) continue;
        // Header names live in strings, which the blanked code no longer has.
        if (/(?:\.get\s*\(|\.header\s*\(|headers\s*\[)\s*['"`](?:user-agent|x-forwarded-for)['"`]/i.test(text.slice(open, end))) { n++; continue; }
        if (carriesPersonal(withoutSafeWrappers(code.slice(open + 1, end - 1)))) n++;
    }
    return n;
}

// inline-pglite: the shapes a hand-rolled node-postgres adapter over PGlite takes.
const INLINE_PGLITE_ADAPTER = /^(?:async\s+)?function\s+(?:adapt\w*|rawQuery|q|query)\s*\(|\browCount\s*:|typeof\s+[\w?.]+\.affectedRows|\.affectedRows\s*\?\?|\bpool\.(?:query|connect)\s*=|\bquery\s*:\s*\(sql, params\)\s*=>\s*pg\.query/m;

// sql-text-test: a SQL shape inside an assertion, in a test with no database engine.
// Upper-case keywords only, with a lower-case identifier after FROM/WHERE/JOIN, so
// prose ("goes out FROM the shared mailbox") and HTTP verbs (`DELETE /x`) stay out.
const SQL_SHAPE = /\bSELECT\b[\s\S]{0,120}?\bFROM\b|\bFROM\s+\\?"?(?!(?:the|a|an|your|this|that)\b)[a-z_][\w.]*|\bINSERT\s+INTO\b|\bUPDATE\s+\\?"?[a-z_]\w*\\?"?\s+SET\b|\bDELETE\s+FROM\b|\bON\s+CONFLICT\b|\bWHERE\s+\\?[a-z_(]|\b(?:ORDER|GROUP)\s+BY\b|\bRETURNING\b|\bJOIN\s+[a-z_]|\bIS\s+(?:NOT\s+)?NULL\b|\bCOALESCE\s*\\?\(|\bLIMIT\s+(?:\\?\$|\d|\\?\?)|\bFOR\s+UPDATE\b|\bSKIP\s+LOCKED\b|\b[a-z_]\w*\s*=\s*\\?\$\d|\bAND\s+[a-z_][\w.]*\s*(?:=|IS\b|IN\b)/;
const SQL_ASSERT_CALL = /(?<![\w$.])(?:assert(?:\s*\.\s*\w+)?|expect)\s*\(/g;
const DB_ENGINE_REF = /pglite|better-sqlite3|node:sqlite|DatabaseSync|sqliteEngine|appEngines|sqliteAppStores|pgAppEngine/i;

function assertsSqlText(text) {
    if (DB_ENGINE_REF.test(text)) return 0;
    const code = blankNonCode(text);
    for (const m of code.matchAll(SQL_ASSERT_CALL)) {
        const open = m.index + m[0].length - 1;
        const end = closeParen(code, open);
        if (end > 0 && SQL_SHAPE.test(text.slice(open, end))) return 1;
    }
    return 0;
}

// empty-catch: a catch clause whose block holds nothing, or only comments.
// `.catch(() => {})` on a promise is a call, not a clause, and is not counted.
const EMPTY_CATCH = /(?<![\w$.])catch\s*(?:\([^)]*\))?\s*\{\s*(?:(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)\s*)*\}/g;

// admin-id-literal: `<x>.id === 'admin'`, `userId !== 'admin'`, `username == "admin"`, either side.
const ADMIN_ID_LITERAL = /(?:\.id|\bid|Id|\busername|Username)\s*[!=]==?\s*['"`]admin['"`]|['"`]admin['"`]\s*[!=]==?\s*[\w$.?]*(?:\.id|\bid|Id|\busername|Username)\b/g;

// rollback-in-store: a ROLLBACK written into a query string by hand.
// `ROLLBACK TO SAVEPOINT` is a step inside a transaction, not the end of one.
const LITERAL_ROLLBACK = /(['"`])\s*ROLLBACK\b(?!\s+TO\b)/g;

// plain-error-in-routes: a plain Error thrown where no try of the same function catches it.
const PLAIN_ERROR_THROW = /(?<![\w$.])throw\s+(?:new\s+)?Error\s*\(/g;
const ROUTE_TEST_FILE = /\.test(?:kit)?\.[cm]?[jt]sx?$/;
// routes/ and the use cases it calls (server/usecases/): what a file moved between the two
// keeps counting in the metrics scoped to the request-facing code.
const REQUEST_LAYER = /^(?:routes|usecases)\//;

// routes-http-free: a file in routes/ with nothing of HTTP in it. `req` / `res` are
// read off the code (comments and strings blanked); the route registration off the
// text, because its path literal is a string. A route in a comment therefore keeps
// a file counted as HTTP, which errs on the side of leaving it in routes/.
const REQ_RES = /(?<![\w$.])(?:req|res)(?![\w$])/;
const ROUTE_REGISTRATION = /\bRouter\s*\(|\.(?:get|post|put|patch|delete|all|use|route)\s*\(\s*['"`]\//;
const ALL_SOURCE = /\.(?:[cm]?[jt]sx?)$/;
const REQUEST_SCHEMA_FILE = /(?:[sS]chemas?|SchemaParts|Body)\.[cm]?[jt]s$/;
const DECLARATION_FILE = /\.d\.[cm]?ts$/;

// long-function
const LONG_FUNCTION_LINES = 200;
const NOT_A_FUNCTION = new Set(['if', 'for', 'while', 'switch', 'catch', 'with', 'await', 'return']);
// After one of these (or at the start), a `/` begins a regex literal, not a
// division. `<` and `>` are left out on purpose: in JSX they precede `</tag>`
// and `/>`, and a closing tag read as a regex would swallow real braces.
const REGEX_BEFORE = /[(,=:[!&|?{};+\-*%~^]$|(?:^|[^\w$])(?:return|typeof|case|do|else|in|of|void|yield|await)$/;

/**
 * The source with every comment, string, template-literal text and regex
 * literal blanked to spaces (newlines kept, so line numbers survive and
 * `${…}` code inside a template stays code). Deterministic and approximate:
 * a quoted string ends at the end of its line, so an apostrophe in JSX text
 * (`<p>Don't</p>`) blanks the rest of that line only; a regex is recognised
 * by the character before the `/`, which a division after `)` or a name
 * gets right and a regex after `)` (`if (x) /a/.test(y)`) gets wrong.
 */
function blankNonCode(text) {
    const out = text.split('');
    const blank = (from, to) => { for (let k = from; k < to; k++) if (out[k] !== '\n') out[k] = ' '; };
    const templateDepth = []; // brace depth at which each open `${` returns to its template
    let depth = 0;
    let i = 0;
    const n = text.length;
    const scanTemplate = (start) => {
        // start is just after a backtick or the `}` closing a `${`. Returns the index to resume code at.
        let k = start;
        while (k < n) {
            const c = text[k];
            if (c === '\\') { k += 2; continue; }
            if (c === '`') { blank(start, k + 1); return k + 1; }
            if (c === '$' && text[k + 1] === '{') {
                blank(start, k + 2);
                templateDepth.push(depth);
                depth++;
                return k + 2;
            }
            k++;
        }
        blank(start, n);
        return n;
    };
    while (i < n) {
        const c = text[i];
        const next = text[i + 1];
        if (c === '/' && next === '/') {
            const end = text.indexOf('\n', i);
            const stop = end < 0 ? n : end;
            blank(i, stop);
            i = stop;
        } else if (c === '/' && next === '*') {
            const end = text.indexOf('*/', i + 2);
            const stop = end < 0 ? n : end + 2;
            blank(i, stop);
            i = stop;
        } else if (c === '\'' || c === '"') {
            let k = i + 1;
            while (k < n && text[k] !== c && text[k] !== '\n') k += text[k] === '\\' ? 2 : 1;
            const stop = Math.min(n, text[k] === c ? k + 1 : k);
            blank(i, stop);
            i = stop;
        } else if (c === '`') {
            blank(i, i + 1);
            i = scanTemplate(i + 1);
        } else if (c === '/' && REGEX_BEFORE.test(out.slice(Math.max(0, i - 80), i).join('').trimEnd() || '(')) {
            let k = i + 1;
            let inClass = false;
            while (k < n && text[k] !== '\n') {
                const r = text[k];
                if (r === '\\') { k += 2; continue; }
                if (r === '[') inClass = true;
                else if (r === ']') inClass = false;
                else if (r === '/' && !inClass) break;
                k++;
            }
            if (k < n && text[k] === '/') { blank(i, k + 1); i = k + 1; } else i++;
        } else if (c === '{') {
            depth++;
            i++;
        } else if (c === '}') {
            depth--;
            if (templateDepth.length && templateDepth[templateDepth.length - 1] === depth) {
                templateDepth.pop();
                blank(i, i + 1);
                i = scanTemplate(i + 1);
            } else i++;
        } else i++;
    }
    return out.join('');
}

/** True when the `{` at `open` in blanked code starts a function body. */
function opensFunction(code, open) {
    let j = open - 1;
    while (j >= 0 && /\s/.test(code[j])) j--;
    if (code[j] === '>' && code[j - 1] === '=') return true; // arrow
    if (code[j] !== ')') {
        // A TypeScript return type between the parameters and the body: `): Promise<X> {`.
        const head = code.slice(Math.max(0, j - 200), j + 1);
        const typed = head.match(/\)\s*:\s*[\w$.<>[\]|&, ]+$/);
        if (!typed) return false;
        j = j - typed[0].length + 1;
    }
    let level = 0;
    for (; j >= 0; j--) {
        if (code[j] === ')') level++;
        else if (code[j] === '(' && --level === 0) break;
    }
    if (j < 0) return false;
    const word = code.slice(Math.max(0, j - 40), j).match(/([\w$]+)\s*$/);
    return !word || !NOT_A_FUNCTION.has(word[1]);
}

/**
 * Plain `throw new Error(` sites outside a try block. Braces are tracked as a
 * stack of try / function / other blocks; a throw is caught when a try sits
 * above it before the nearest function boundary (a callback defined inside a
 * try runs later, outside it).
 */
function countUncaughtPlainThrows(text) {
    const code = blankNonCode(text);
    const sites = [...code.matchAll(PLAIN_ERROR_THROW)].map((m) => m.index);
    if (!sites.length) return 0;
    const stack = [];
    const caught = () => {
        for (let k = stack.length - 1; k >= 0; k--) {
            if (stack[k] === 'try') return true;
            if (stack[k] === 'fn') return false;
        }
        return false;
    };
    let next = 0;
    let n = 0;
    for (let i = 0; i < code.length && next < sites.length; i++) {
        if (i === sites[next]) {
            if (!caught()) n++;
            next++;
        }
        const c = code[i];
        if (c === '{') stack.push(/(?<![\w$.])try\s*$/.test(code.slice(Math.max(0, i - 16), i)) ? 'try' : (opensFunction(code, i) ? 'fn' : 'block'));
        else if (c === '}') stack.pop();
    }
    return n;
}

/** Functions whose body spans more than LONG_FUNCTION_LINES lines, braces included. */
function countLongFunctions(text) {
    const code = blankNonCode(text);
    const stack = [];
    let line = 1;
    let n = 0;
    for (let i = 0; i < code.length; i++) {
        const c = code[i];
        if (c === '\n') line++;
        else if (c === '{') stack.push(opensFunction(code, i) ? line : 0);
        else if (c === '}') {
            const start = stack.pop();
            if (start && line - start + 1 > LONG_FUNCTION_LINES) n++;
        }
    }
    return n;
}

// ── Outbound and input-boundary metrics (server) ──────────────────────
// bare-fetch: a call to the global fetch in server code. Every outbound request
// whose target a user, document, model or admin can influence goes through the
// guarded fetch (utils/ssrfGuard.js safeFetch, utils/nextcloudTarget.js
// nextcloudFetch, core/http/*), which resolves the host and refuses private,
// loopback and link-local addresses on every hop. The guard modules and the
// provider adapters (fixed vendor hosts) are the allow-list.
const BARE_FETCH = /(?<![\w$.])fetch\s*\(/g;
const BARE_FETCH_ALLOWED = /^(?:utils\/ssrfGuard\.js|utils\/nextcloudTarget\.js|core\/http\/|core\/providers\/|telemetry\/|scripts\/|testUtils\/)/;
// static-mount: express.static(...) without a setHeaders option. A static mount
// serves whatever lands in the directory, so the headers (nosniff, a sandbox
// CSP, attachment for anything that is not an image) are the only thing that
// keeps an uploaded file from running as a page on the app origin.
const STATIC_MOUNT = /\bexpress\s*\.\s*static\s*\(/g;
// multer-guard: a multer(...) instance in a file that never references the
// upload guard (middleware/uploadGuard.js sniffs the bytes and sanitises SVG;
// middleware/uploadedImage.js receives an image through it);
// multer's fileFilter only sees the client's own mimetype.
const MULTER_CALL = /(?<![\w$.])multer\s*\(/g;
// env-parseint-fallback: parseInt(process.env.X) || n (or Number(...)): zero and
// an unparsable value both fall back to n, so 0 cannot be configured and a bad
// value is ignored without a word. server/utils/envNumber.mts reads them instead.
const ENV_PARSEINT_FALLBACK = /\b(?:parseInt|Number|parseFloat)\s*\(\s*process\.env\.[^()]*\)\s*\|\|\s*\d/g;
// unnamed-rate-limit: a perUserRateLimit( call whose arguments name no `name`
// option (`name: '…'`, or the shorthand `name`). The definition of the function
// itself destructures `name` and so does not count.
const RATE_LIMIT_CALL = /(?<![\w$.])perUserRateLimit\s*\(/g;
const NAME_OPTION = /(?<![\w$.])name\s*[:,})]/;

/** perUserRateLimit( calls without a `name` option. */
function countUnnamedRateLimiters(text) {
    const code = blankNonCode(text);
    let n = 0;
    for (const call of code.matchAll(RATE_LIMIT_CALL)) {
        const open = call.index + call[0].length - 1;
        let depth = 0;
        let close = open;
        for (; close < code.length; close++) {
            if (code[close] === '(') depth++;
            else if (code[close] === ')' && --depth === 0) break;
        }
        if (!NAME_OPTION.test(code.slice(open, close + 1))) n++;
    }
    return n;
}
// secret-equality: === or !== with a secret-shaped identifier on the left and a
// value (not a literal, null or undefined) on the right. `token` is left out of
// the shape on purpose: most token comparisons in the tree are lookups of an
// id in a list, not a credential check, and a metric that counted those would
// name the wrong sites. A secret, key, signature or one-time code is never a
// lookup. This is the shape a comparison whose
// timing leaks how many leading bytes matched. The target is
// crypto.timingSafeEqual on equal-length buffers.
const SECRET_EQUALITY = /(?:\b[\w$]+\.)*\b([\w$]*(?:secret|apikey|api_key|signature|passcode|otp|sharedkey)[\w$]*)\s*[!=]==?\s*(?!null\b|undefined\b|true\b|false\b|typeof\b|[\x27"`\d])([\w$]+(?:\.[\w$]+)*)/gi;
const SECRET_EQUALITY_NOT = /(?:type|kind|id|count|length|len|name|mode|status|used|exp|limit|url|path|ttl|source|scope|shape|format|provider|version|family|prefix)$/i;
// instance-config-gate: a file that writes instance-wide config
// (stores/configStore setConfig / setSecret / deleteConfig) without the
// platform-admin gate. Instance-wide settings are the whole install's: on a
// multi-tenant deployment an organisation-level role may not write them.
const CONFIG_WRITE = /\b(?:setSecret|setConfig|deleteConfig|setSecretIfAbsent)\s*\(/;
const CONFIG_STORE_REF = /configStore/;
// requirePlatformAdmin / createPlatformAdminGate (auth/requirePlatformAdmin.js) and the
// isAdminUser helper of routes/ai/config/shared.js, which is built on it.
const PLATFORM_GATE_REF = /requirePlatformAdmin|createPlatformAdminGate|isAdminUser|requireSuperAdmin|isSuperAdmin/;

function countSecretEquality(text) {
    const code = blankNonCode(text);
    let n = 0;
    for (const m of code.matchAll(SECRET_EQUALITY)) {
        // The LAST segment names the value compared; `secretMeta.origin` is not a secret.
        if (SECRET_EQUALITY_NOT.test(m[1])) continue;
        n++;
    }
    return n;
}

function countStaticMountsWithoutHeaders(text) {
    const code = blankNonCode(text);
    let n = 0;
    for (const m of code.matchAll(STATIC_MOUNT)) {
        const open = m.index + m[0].length - 1;
        const end = closeParen(code, open);
        if (end < 0 || !/setHeaders/.test(text.slice(open, end))) n++;
    }
    return n;
}

function countMulterWithoutGuard(text) {
    if (/uploadGuard|uploadedImage|receiveImageMiddleware/.test(text)) return 0;
    return (blankNonCode(text).match(MULTER_CALL) || []).length;
}

const SEARCH_INPUT = /\btype=(?:"search"|'search'|\{\s*['"]search['"]\s*\})/g;
const PRESSED = /\baria-pressed\b/g;

/** Hand-made list search fields and pill toggles (see bespoke-filter-search). */
function countBespokeFilterSearch(text) {
    let n = (text.match(SEARCH_INPUT) || []).length;
    for (const m of text.matchAll(PRESSED)) {
        if (text.slice(Math.max(0, m.index - 400), m.index + 400).includes('rounded-full')) n++;
    }
    return n;
}

const METRICS = {
    'bespoke-filter-search': {
        include: (rel) => !TEST_FILE.test(rel) && !rel.startsWith('ui/') && /\.[jt]sx$/.test(rel),
        measure: (text) => countBespokeFilterSearch(text),
        what: 'hand-drawn search boxes and filter pills outside src/ui',
        advice: 'use SearchField (ui/fields), FilterChip (ui/FilterChip) or FilterTabs (ui/FilterTabs) instead',
    },
    'inline-style': {
        measure: countMatches(/\bstyle=\{\s*\{/g),
        what: 'inline style objects',
        advice: 'use a Tailwind class on the theme variable (text-[var(--x)], bg-[var(--x)]) instead',
    },
    'fire-event': {
        measure: countMatches(/\bfireEvent\.(?:click|dblClick|change|input|mouseOver|mouseEnter|mouseOut|mouseLeave)\s*\(/g),
        what: 'fireEvent calls with a userEvent equivalent',
        advice: 'use `const user = userEvent.setup()` and `await user.click()` / `user.type()` / `user.hover()` instead',
    },
    'module-mock': {
        include: (rel) => TEST_FILE.test(rel),
        // On the code only: a comment that explains why a test does NOT use require.cache is not a mock.
        measure: (text) => (MODULE_MOCK_PATTERN.test(blankNonCode(text)) ? 1 : 0),
        what: 'test files mocking through the module system',
        advice: 'inject the dependency through the module\'s init()/factory seam (server), or a prop, context provider or msw handler (agent-hub, mobile), instead',
    },
    'authfetch-effect': {
        include: (rel) => !TEST_FILE.test(rel),
        // On the code only: a word in a comment is not a call.
        measure: (text) => {
            const code = blankNonCode(text);
            return UNCHECKED_NAME.test(code) && /\buseEffect\b/.test(code) ? 1 : 0;
        },
        what: 'files pairing authFetch or apiFetch with useEffect',
        advice: 'read through useQuery/useMutation in src/api/queries/ instead',
    },
    'fetch-in-effect': {
        include: (rel) => !TEST_FILE.test(rel) && /\.[jt]sx?$/.test(rel),
        // The AST question authfetch-effect only approximates: does an effect
        // call the network, directly, through an api/ helper, or through a local
        // loader. Moving authFetch into a wrapper does not move it out of here.
        measure: (text, _pkg, rel) => fetchInEffect(text, rel),
        what: 'files whose useEffect makes a network call (directly, via an api/ helper or a local loader)',
        advice: 'read through a useQuery hook in src/api/queries/ and derive state from its data; scripts/effect-fetch.mjs says what counts',
    },
    'authfetch-outside-api': {
        include: (rel) => !TEST_FILE.test(rel) && !rel.startsWith('api/') && rel !== 'utils/helpers.ts',
        measure: (text) => (UNCHECKED_CALL.test(blankNonCode(text)) ? 1 : 0),
        what: 'files calling authFetch or apiFetch outside src/api',
        advice: 'call through api/typedRequest.ts instead (apiJson / apiRequest with an operation key of api/apiTypes.generated.ts; apiFetch counts here like authFetch), or a reader in api/queries/ built on it,',
    },
    'url-outside-api': {
        include: (rel) => !TEST_FILE.test(rel) && !rel.startsWith('api/'),
        measure: (text) => buildsUrlOutsideApi(text),
        what: 'files building an API URL or calling mutate() outside src/api',
        advice: 'call through api/typedRequest.ts (apiJson / apiRequest / apiFetch / apiUrl with an operation key of api/apiTypes.generated.ts), or an api/ helper built on it,',
    },
    'big-file': {
        include: (rel) => !TEST_FILE.test(rel) && !BIG_FILE_EXEMPT.test(rel),
        measure: (text, pkg) => (lineCount(text) > (BIG_FILE_LIMIT[pkg] ?? 400) ? 1 : 0),
        what: 'files over the line limit',
        advice: 'split the file by responsibility (container, hooks, presentation; or one module per phase) instead',
    },
    'line-ref': {
        measure: (text) => {
            let n = 0;
            for (const line of text.split('\n')) if (COMMENT_LINE.test(line) && LINE_REF.test(line)) n++;
            return n;
        },
        what: 'comments pointing at a line number',
        advice: 'name the function or symbol instead — line numbers go stale with the next edit above them',
    },
    'history-comments': {
        // Migrations describe a past on purpose; tests are not shipped source.
        include: (rel) => !TEST_FILE.test(rel) && !/^migrations\//.test(rel),
        measure: (text) => {
            let n = 0;
            for (const line of text.split('\n')) if (COMMENT_LINE.test(line) && HISTORY_COMMENT.test(line)) n++;
            return n;
        },
        what: 'comment lines that narrate history (used to, previously, before this, round N, PR/issue numbers)',
        advice: 'state what holds now and why (a constraint, a hazard, what breaks if it changes); who changed what when belongs in the commit message',
    },
    'status-5xx': {
        include: (rel) => !TEST_FILE.test(rel),
        measure: countMatches(/\.status\(\s*5\d\d\s*\)/g),
        what: 'hand-written .status(5xx) responses',
        advice: 'throw an HttpError (core/http/errors.js) or call next(err) and let core/http/terminalErrorHandler.js answer',
    },
    'error-echo': {
        include: (rel) => !TEST_FILE.test(rel),
        measure: countMatches(/\.json\(\s*\{\s*error:\s*[A-Za-z_$][\w$]*\.message\s*\}\s*\)/g),
        what: 'responses that echo an error object\'s own message',
        advice: 'throw an HttpError(status, code, message) with a message written for the caller (core/http/errors.js), or rethrow and let core/http/terminalErrorHandler.js answer',
    },
    'explicit-any': {
        include: (rel) => !TEST_FILE.test(rel) && /\.tsx?$/.test(rel),
        measure: countMatches(/:\s*any\b|(?<![\w$])as\s+any\b|<any>/g),
        what: 'explicit any types',
        advice: 'give it a real type, use unknown and narrow it, or make the function generic',
    },
    'jsdoc-loose-type': {
        include: (rel) => !TEST_FILE.test(rel) && /\.[cm]?[jt]s$/.test(rel) && !rel.endsWith('.d.ts'),
        measure: countMatches(/\{\s*(?:any|\*|Function|Object|object)\s*\}/g),
        what: 'JSDoc types that are any, *, Function, Object or object',
        advice: 'name the real type: the shape as a typedef or inline object type, a function signature `(a: string) => void`, `unknown` plus narrowing, or a generic',
    },
    'eslint-disable': {
        include: (rel) => !TEST_FILE.test(rel) && /\.[cm]?[jt]sx?$/.test(rel),
        measure: countMatches(/(?:\/\/|\/\*)\s*eslint-disable\b/g),
        what: 'eslint-disable comments',
        advice: 'fix what the rule flags; a rule that is wrong for a whole file belongs in the eslint config, with its reason',
    },
    'as-unknown-as': {
        include: (rel) => !TEST_FILE.test(rel),
        measure: countMatches(/\bas\s+unknown\s+as\b/g),
        what: 'as unknown as double casts',
        advice: 'write a type guard, or fix the type where the value is produced',
    },
    'log-user-content': {
        // Operator CLIs under scripts/ print to the operator's own terminal (a dry
        // run lists the accounts it would delete), not to the server log.
        include: (rel) => !TEST_FILE.test(rel) && !/^(?:scripts|testUtils)\//.test(rel) && !/(^|\/)__tests__\//.test(rel),
        measure: (text) => countLogPersonal(text),
        what: 'log calls that carry personal data or user content (e-mail, name, phone, IP, user agent, subject, body, prompt, file name, message text)',
        advice: 'log an id, a length or a count instead, or pass the value through log.textForLog() / log.nameForLog() (telemetry/logSafe.js)',
    },
    'sse-head': {
        include: (rel) => !TEST_FILE.test(rel) && !rel.startsWith('core/http/'),
        measure: countMatches(/['"]Content-Type['"]\s*[:,]\s*['"`]text\/event-stream|\.type\(\s*['"`]text\/event-stream/gi),
        what: 'hand-written text/event-stream heads outside core/http',
        advice: 'open the stream with openSse() from core/http/sseHelpers.js (headers/flush/heartbeat options keep a route\'s own wire head)',
    },
    'local-zod-helper': {
        // Route and auth files only: elsewhere these names mean other things
        // (integrations/shared/idList.js parses a query string). Top-level
        // declarations only, so a local `const choice = data.choices[0]`
        // inside a handler is not one.
        include: (rel) => !TEST_FILE.test(rel) && /^(routes|auth)\//.test(rel),
        measure: countMatches(/^(?:const|let|function)\s+(?:worded|bodyOf|queryOf|choice|flag|wholeNumber|idList|closedObject|orEmpty)\b/gm),
        what: 'local copies of the zod schema helpers in routes/ and auth/',
        advice: 'import the helper from core/http/schemaParts.js (worded, bodyOf, queryOf, choice, flag, wholeNumber, idList, closedObject, orEmpty), or give a deliberately different helper its own name',
    },
    'dutch-comment': {
        // The dictionaries hold translations and translator notes; their
        // language is their content, not a comment-policy question.
        include: (rel) => !/(^|\/)i18n\//.test(rel),
        measure: (text) => {
            for (const line of text.split('\n')) {
                if (!COMMENT_LINE.test(line)) continue;
                const words = new Set((line.match(DUTCH_WORD) || []).map((w) => w.toLowerCase()));
                if (words.size >= 2) return 1;
            }
            return 0;
        },
        what: 'files with Dutch comments',
        advice: 'write the comment in English (Dutch belongs in the i18n dictionaries)',
    },
    'import-zones': {
        include: (rel) => !TEST_FILE.test(rel) && ZONE_OF(rel) in FORBIDDEN_ZONES,
        measure: (text, pkg, rel) => {
            const forbidden = FORBIDDEN_ZONES[ZONE_OF(rel)];
            for (const [, , spec] of text.matchAll(IMPORT_SPEC)) {
                const target = resolveImport(spec, rel);
                if (target && forbidden.has(ZONE_OF(target))) return 1;
            }
            return 0;
        },
        what: 'files importing against the layer direction (api/hooks -> components/pages, components -> pages)',
        advice: 'move the shared piece down into api/, hooks/ or components/ and import it from there',
    },
    'unchecked-mutation': {
        include: (rel) => !TEST_FILE.test(rel),
        measure: (text) => countUncheckedMutations(text),
        what: 'non-GET authFetch or apiFetch calls whose Response is not checked',
        advice: 'call mutate() from src/api/mutate.ts or apiRequest() from src/api/typedRequest.ts (both throw on a non-2xx answer) and show the error, or check res.ok',
    },
    'inline-pglite': {
        include: (rel) => TEST_FILE.test(rel) && !rel.startsWith('testUtils/'),
        measure: (text) => (/\bnew PGlite\(/.test(text) && INLINE_PGLITE_ADAPTER.test(text) ? 1 : 0),
        what: 'test files with their own PGlite adapter',
        advice: 'use pgliteQuery(pg) / usePglitePool() from testUtils/pglitePool.js or pgliteDb()/dbFacade() from testUtils/pgliteDb.js instead',
    },
    'sql-text-test': {
        include: (rel) => TEST_FILE.test(rel) && !rel.startsWith('testUtils/'),
        measure: (text) => assertsSqlText(text),
        what: 'test files asserting on SQL text without a database',
        advice: 'call the store\'s public functions against testUtils/pglitePool.js (usePglitePool) or pgliteDb.js and assert what the database holds or returns',
    },
    'empty-catch': {
        include: (rel) => !TEST_FILE.test(rel),
        measure: countMatches(EMPTY_CATCH),
        what: 'empty catch blocks',
        advice: 'handle the error, log it (log.warn / log.debug with the reason it is safe to go on), or rethrow it; a comment alone hides the failure',
    },
    'swallowed-error': {
        include: (rel) => !TEST_FILE.test(rel) && !rel.startsWith('testUtils/'),
        // Server only: the sites are `log.debug` catches and promise fallbacks of the Node code.
        measure: (text, pkg, rel) => (pkg === 'server' ? countSwallowed(text, path.join(ROOT, pkg, rel)) : 0),
        what: 'catches that swallow an error without a trace above debug level',
        advice: 'use bestEffort(label, e) or fallback(label, e, value) from utils/bestEffort.js, or `if (!isMissingTable(e)) throw e;` from utils/isMissingTable.js; node scripts/catch-classify.mjs --list shows the buckets',
    },
    'admin-id-literal': {
        include: (rel) => !TEST_FILE.test(rel) && !rel.startsWith('testUtils/') && rel !== 'auth/platformOperator.js',
        measure: (text) => {
            let n = 0;
            for (const line of text.split('\n')) if (!COMMENT_LINE.test(line)) n += (line.match(ADMIN_ID_LITERAL) || []).length;
            return n;
        },
        what: "comparisons of a user id or username to the literal 'admin'",
        advice: 'use isPlatformOperator(userOrId) from auth/platformOperator.js instead; it names why that account is special',
    },
    'rollback-in-store': {
        include: (rel) => !TEST_FILE.test(rel) && rel.startsWith('stores/'),
        measure: countMatches(LITERAL_ROLLBACK),
        what: 'hand-written ROLLBACKs in stores/',
        advice: 'wrap the work in db.withTransaction(async (client) => { … }) (server/db.js): it owns BEGIN, COMMIT, ROLLBACK and the release',
    },
    'store-write-tx': {
        include: (rel) => isStoreSource(rel),
        ext: ALL_SOURCE,
        measure: (text, pkg, rel) => (pkg === 'server' ? nonAtomicWrites(text, rel).length : 0),
        what: 'store functions writing two or more tables without a transaction',
        advice: "wrap the writes in db.withTransaction(async (client) => { … }) (or runTransaction on an injected client), take the caller's client where a caller already holds a transaction, or mark a function that is stepwise on purpose with `// stepwise: <why>`; node scripts/store-write-tx.mjs lists them",
    },
    'db-in-routes': {
        include: (rel) => !TEST_FILE.test(rel) && REQUEST_LAYER.test(rel),
        measure: (text, pkg, rel) => {
            let n = 0;
            // A JSDoc type (`typeof import('../db').getAll`) is no runtime import.
            const code = text.replace(/\/\*[\s\S]*?\*\//g, '');
            for (const [, , spec] of code.matchAll(IMPORT_SPEC)) {
                if (/^(?:db|db\.js)$/.test(resolveImport(spec, rel) ?? '')) n++;
            }
            return n;
        },
        what: 'imports of db.js in routes/',
        advice: 'move the query into a store (stores/) or a service in core/ and call that from the route',
    },
    'plain-error-in-routes': {
        include: (rel) => REQUEST_LAYER.test(rel) && !ROUTE_TEST_FILE.test(rel),
        measure: (text) => countUncaughtPlainThrows(text),
        what: 'plain Errors thrown in routes/ outside a try block',
        advice: "throw an HttpError(status, code, message) from core/http/errors.js (a 4xx with a sentence for the caller's mistake, a 502/503 for an upstream or missing service) and keep a plain Error for a real bug",
    },
    'routes-http-free': {
        include: (rel) => rel.startsWith('routes/') && !ROUTE_TEST_FILE.test(rel) && !DECLARATION_FILE.test(rel) && !REQUEST_SCHEMA_FILE.test(rel),
        ext: ALL_SOURCE,
        measure: (text) => (REQ_RES.test(blankNonCode(text)) || ROUTE_REGISTRATION.test(text) ? 0 : 1),
        what: 'files under routes/ that neither take req/res nor register a route',
        advice: 'move the file into server/usecases/ (same sub-folder, git mv, repoint the requires): routes/ holds the HTTP adapters, the code they call lives below them',
    },
    'deep-imports': {
        include: (rel) => !isDeepImportsExcluded(rel),
        measure: (text, pkg, rel) => (pkg === 'agent-hub' ? deepSpecifiers(text, rel).length : 0),
        what: 'import specifiers climbing three or more levels instead of using the @/ alias',
        advice: "write the import as '@/<path from src>' (`node scripts/deep-imports.mjs <file>` rewrites a file); a file mobile executes or mirrors stays relative and is listed in scripts/deep-imports.exclude.json",
    },
    'long-function': {
        include: (rel) => !TEST_FILE.test(rel),
        measure: (text) => countLongFunctions(text),
        what: `functions over ${LONG_FUNCTION_LINES} lines`,
        advice: 'split the function: extract the phases into named helpers (or hooks and subcomponents for a React component)',
    },
    'bare-fetch': {
        include: (rel) => !TEST_FILE.test(rel) && !BARE_FETCH_ALLOWED.test(rel),
        measure: (text) => (blankNonCode(text).match(BARE_FETCH) || []).length,
        what: 'calls to the global fetch outside the guard modules and the provider adapters',
        advice: 'use safeFetch (utils/ssrfGuard.js) for any target a user, document, model or admin can influence, nextcloudFetch for Nextcloud hosts; a fixed vendor host belongs in core/providers/',
    },
    'static-mount': {
        include: (rel) => !TEST_FILE.test(rel),
        measure: (text) => countStaticMountsWithoutHeaders(text),
        what: 'express.static mounts without a setHeaders option',
        advice: "give the mount setHeaders with X-Content-Type-Options: nosniff, a sandbox Content-Security-Policy and Content-Disposition: attachment for anything that is not an image (routes/branding.js and routes/icons.js show the shape)",
    },
    'multer-guard': {
        include: (rel) => !TEST_FILE.test(rel),
        measure: (text) => countMulterWithoutGuard(text),
        what: 'multer instances in files that never use middleware/uploadGuard or middleware/uploadedImage',
        advice: 'run the upload through uploadGuard (sniffs the bytes, sanitises SVG) and derive the stored extension from the sniffed type, never from the client mimetype or file name',
    },
    'env-parseint-fallback': {
        include: (rel) => !TEST_FILE.test(rel),
        measure: (text) => (blankNonCode(text).match(ENV_PARSEINT_FALLBACK) || []).length,
        what: 'numeric env vars parsed as parseInt(process.env.X) || default, where 0 cannot be configured',
        advice: 'read it with envInt / envNumber from server/utils/envNumber.mts: envInt(\'X\', default, { min: 1 }) where 0 means nothing, { min: 0 } where 0 means off; a bad value is logged once and the default is used',
    },
    'unnamed-rate-limit': {
        include: (rel) => !ROUTE_TEST_FILE.test(rel) && !rel.startsWith('testUtils/'),
        ext: ALL_SOURCE,
        measure: (text) => countUnnamedRateLimiters(text),
        what: 'perUserRateLimit calls without a name (a limit counted per process)',
        advice: "give the limiter a `name` (utils/perUserRateLimit.js): with Redis its count is then shared by every replica",
    },
    'secret-equality': {
        include: (rel) => !TEST_FILE.test(rel) && !rel.startsWith('testUtils/'),
        measure: (text) => countSecretEquality(text),
        what: '=== / !== comparisons of a secret, API key, signature or one-time code against another value',
        advice: 'compare secrets with crypto.timingSafeEqual on equal-length buffers (utils/ssrfGuard.js and auth/connectorSig.js show the shape); a shape or presence check on a token is fine when it is renamed to say so',
    },
    'instance-config-gate': {
        // The request-facing layers: a service that writes a setting on the
        // operator's behalf is gated by whoever called it.
        include: (rel) => !TEST_FILE.test(rel) && /^(?:routes|usecases|auth)\//.test(rel),
        measure: (text) => (CONFIG_WRITE.test(text) && CONFIG_STORE_REF.test(text) && !PLATFORM_GATE_REF.test(text) ? 1 : 0),
        what: 'files that write instance-wide config (configStore setConfig / setSecret / deleteConfig) without a platform-admin gate',
        advice: 'gate the write with requirePlatformAdmin (super admin, or an admin permission only on a self-hosted install); an organisation-level permission may not change settings the whole install shares',
    },
    'tenant-matrix-exemptions': {
        // One file: the routes with a path parameter that no fixture kind of the
        // tenant-isolation matrix drives yet (server/tenantIsolation.matrix.test.js).
        include: (rel) => rel === 'tenantIsolation.exemptions.json',
        extraFiles: ['tenantIsolation.exemptions.json'],
        measure: (text) => Object.keys(JSON.parse(text).routes || {}).length,
        what: 'routes with a path parameter the tenant-isolation matrix does not drive yet',
        advice: 'add the route to a kind in server/testUtils/tenantFixtures.js (or add the kind) and remove its entry from server/tenantIsolation.exemptions.json',
    },
};// deep-imports parses with the TypeScript compiler API: loaded on demand, like the other parsers.
let deepSpecifiers;
let isDeepImportsExcluded;
const args = process.argv.slice(2);
const [metricName, pkg] = args.filter((a) => !a.startsWith('--'));
// The metrics that need a parser: loaded on demand, so the others run without it.
let countSwallowed;
if (metricName === 'swallowed-error') ({ countSwallowed } = await import('./catch-classify.mjs'));
let fetchInEffect;
if (metricName === 'fetch-in-effect') ({ fetchInEffect } = await import('./effect-fetch.mjs'));
let nonAtomicWrites;
let isStoreSource;
if (metricName === 'store-write-tx') ({ nonAtomicWrites, isStoreSource } = await import('./store-write-tx.mjs'));
if (metricName === 'deep-imports') ({ deepSpecifiers, isExcluded: isDeepImportsExcluded } = await import('./deep-imports.mjs'));
const metric = METRICS[metricName];
if (!metric || !pkg) {
    console.error(`count-ratchet: usage: node scripts/count-ratchet.mjs <${Object.keys(METRICS).join('|')}> <package> [--update] [--list]`);
    process.exit(2);
}
const update = args.includes('--update');
const list = args.includes('--list');

const dir = path.resolve(ROOT, pkg);
const srcDir = fs.existsSync(path.join(dir, 'src')) ? path.join(dir, 'src') : dir;
const scanned = path.relative(dir, srcDir) || '.';
const under = scanned === '.' ? `in ${pkg}` : `under ${scanned}`;
const budgetFile = path.join(dir, `.${metricName}-ratchet.json`);

// Same fence as the TypeScript ratchet: a vendored copy or a build artefact
// must not be able to move the count in either direction.
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', '.vite']);

function collect(from, into) {
    for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
        const full = path.join(from, entry.name);
        if (entry.isDirectory()) {
            if (!SKIP_DIRS.has(entry.name)) collect(full, into);
        } else if (entry.isFile() && (metric.ext || /\.[jt]sx?$/).test(entry.name)) {
            into.push(full);
        }
    }
    return into;
}

if (!fs.existsSync(dir)) {
    console.error(`count-ratchet: ${path.relative(ROOT, dir) || pkg} not found — is "${pkg}" a package directory?`);
    process.exit(2);
}

const rows = [];
let count = 0;
// A metric may name files the extension filter leaves out (a JSON list it counts).
const files = collect(srcDir, []);
for (const extra of metric.extraFiles || []) {
    const full = path.join(srcDir, extra);
    if (fs.existsSync(full)) files.push(full);
}
for (const file of files) {
    const rel = path.relative(dir, file).split(path.sep).join('/');
    const srcRel = path.relative(srcDir, file).split(path.sep).join('/');
    if (metric.include && !metric.include(srcRel)) continue;
    const n = metric.measure(fs.readFileSync(file, 'utf8'), pkg, srcRel);
    if (n === 0) continue;
    count += n;
    rows.push([n, rel]);
}

if (list) {
    rows.sort((a, b) => b[0] - a[0] || a[1].localeCompare(b[1]));
    for (const [n, file] of rows) console.log(`${String(n).padStart(5)}  ${file}`);
    console.log('');
    // Listing only reads: without a budget yet it must not record one.
    if (!update && !fs.existsSync(budgetFile)) process.exit(0);
}

const existing = fs.existsSync(budgetFile) ? JSON.parse(fs.readFileSync(budgetFile, 'utf8')) : null;

if (update || !existing) {
    const next = {
        _comment: `Highest number of ${metric.what} ${path.relative(ROOT, srcDir).split(path.sep).join('/')} may still carry. Lower it with \`node scripts/count-ratchet.mjs ${metricName} ${pkg} --update\` after a conversion; raising it is a deliberate edit that belongs in a commit message with a reason.`,
        _generated: new Date().toISOString().slice(0, 10),
        count: existing ? Math.min(count, existing.count) : count,
    };
    fs.writeFileSync(budgetFile, `${JSON.stringify(next, null, 2)}\n`);
    console.log(`Budget written to ${path.relative(ROOT, budgetFile)}: ${next.count} ${metric.what} (measured ${count} in ${rows.length} files)`);
    process.exit(0);
}

if (count > existing.count) {
    console.error(`❌ ${pkg}: ${count} ${metric.what} ${under}, budget is ${existing.count} — ${metric.advice} rather than raising the budget (\`--list\` shows where they are)`);
    process.exit(1);
}
if (count < existing.count) {
    console.log(`✅ ${pkg}: ${count} ${metric.what} ${under}, under the budget of ${existing.count}. Run \`node scripts/count-ratchet.mjs ${metricName} ${pkg} --update\` to lower it.`);
} else {
    console.log(`➖ ${pkg}: ${count} ${metric.what} ${under}, at budget`);
}
