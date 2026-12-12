'use strict';

/**
 * The test twin of an app is invisible: it is in no list, search result or count. A twin is a row
 * of studio_apps (`twin_of` set, owner 'twin:<appId>', never published, in no project), so every
 * READ of studio_apps either narrows by the app's id, its owner, or organisation plus publication
 * (a twin passes none of them), says `twin_of IS NULL`, or has a reason in
 * ./twinVisibility.reasons.js. The inventory is testUtils/studioAppsReads.js, over every source
 * file of the server: a new read that forgets the twin fails here, naming the file and line.
 *
 * The same twin, created for real and listed through the app store's own lists, is
 * appStudio/goLive/twin.pg.test.js.
 *
 * Run: cd server && node --test stores/studioApp/twinVisibility.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { studioAppsReads, classify } = require('../../testUtils/studioAppsReads');
const REASONS = require('./twinVisibility.reasons');

const sites = studioAppsReads();

test('the inventory finds the reads it must (it is not vacuous)', () => {
    assert.ok(sites.length >= 50, `only ${sites.length} reads of studio_apps found: the reader lost them`);
    const files = new Set(sites.map((s) => s.file));
    for (const f of ['stores/studioApp/apps.js', 'stores/studioApp/publication.js', 'stores/adoption/kinds.js', 'stores/agent/agentUsage.js', 'core/kb/kbUsage.js']) {
        assert.ok(files.has(f), `${f} reads studio_apps and is missing from the inventory`);
    }
    // The list of the apps a person may open: by owner, or by organisation and publication.
    const list = sites.find((s) => s.file === 'stores/studioApp/apps.js' && /is_published = true and organization_id/i.test(s.statement));
    assert.ok(list && list.how === 'owner', 'the list of accessible apps is classified');
});

test('every read of studio_apps narrows to an id, an owner, or published apps of an organisation, excludes twins, or says why', () => {
    const open = sites.filter((s) => s.how === 'open' && !Object.hasOwn(REASONS, s.key));
    assert.deepEqual(open.map((s) => `${s.file}:${s.line} (${s.key}): ${s.statement.slice(0, 140)}`), [],
        'A read of studio_apps can show the test twin of an app. Leave twins out of it (a twin_of condition), or give a reason in stores/studioApp/twinVisibility.reasons.js.');
});

test('every reason names a read that still exists and is still open (the list never goes stale)', () => {
    const byKey = new Map(sites.map((s) => [s.key, s]));
    const stale = Object.keys(REASONS).filter((k) => !byKey.has(k) || byKey.get(k).how !== 'open');
    assert.deepEqual(stale, [], 'Remove these reasons: their read changed or narrows by itself now.');
    for (const [key, reason] of Object.entries(REASONS)) assert.ok(typeof reason === 'string' && reason.length > 20, `${key} has a reason a person can read`);
});

test('a table name handed to a function that builds the statement is a read of its own', () => {
    const named = sites.filter((s) => s.file === 'compliance/dataPortability/exportRegistry.js');
    assert.ok(named.some((s) => /orgCount\('studio_apps'/.test(s.statement)), 'the portability count of apps is in the inventory');
    assert.ok(named.every((s) => s.how === 'excluded'), 'and it leaves twins out');
    const usage = sites.find((s) => s.file === 'appStudio/studioAppQuota.js' && /is_published/.test(s.statement) && /db_size/.test(s.statement));
    assert.ok(usage && usage.how === 'excluded', 'the per-app usage view of an organisation leaves twins out');
});

test('the counts, where-used lists and indexing backlogs that a twin would join exclude it by name', () => {
    for (const file of ['stores/adoption/kinds.js', 'stores/agent/agentUsage.js', 'core/kb/kbUsage.js', 'stores/automationUsageStore.js', 'stores/appDataDbStatus.mts']) {
        const reads = sites.filter((s) => s.file === file);
        assert.ok(reads.some((s) => s.how === 'excluded'), `${file} excludes twins`);
    }
});

/** Statements and how they narrow the studio_apps rows: the classifier's own cases. */
const CASES = [
    ['by id', 'SELECT * FROM studio_apps WHERE id = $1', '', 'id'],
    ['by a list of ids', 'SELECT a.id FROM studio_apps a WHERE a.id = ANY($1::text[])', 'a', 'id'],
    ['the twin of one app', 'SELECT id FROM studio_apps WHERE twin_of = $1', '', 'id'],
    ['by owner', 'SELECT * FROM studio_apps WHERE user_id = $1', '', 'owner'],
    ['published in an organisation', 'SELECT * FROM studio_apps WHERE organization_id = $1 AND is_published = TRUE', '', 'orgPublished'],
    ['twins left out', 'SELECT * FROM studio_apps WHERE twin_of IS NULL', '', 'excluded'],
    ['another table\'s id', 'FROM studio_apps o LEFT JOIN users u ON u.id = o.user_id', 'o', 'open'],
    ['an id compared with another table', 'SELECT a.id FROM studio_apps a WHERE NOT EXISTS (SELECT 1 FROM x i WHERE i.consumer_id = a.id)', 'a', 'open'],
    ['a count per organisation', 'SELECT COUNT(*) FROM studio_apps WHERE organization_id = $1', '', 'open'],
    ['every app on an engine', 'SELECT * FROM studio_apps WHERE engine = \'pg\'', '', 'open'],
    ['the published flag in the SELECT list only', 'SELECT s.id, s.is_published FROM studio_apps s WHERE s.organization_id = $1', 's', 'open'],
    ['a subquery in the SELECT list', 'SELECT (SELECT 1 FROM x t WHERE t.id = $1) AS n FROM studio_apps s WHERE s.organization_id = $2', 's', 'open'],
];

test('the classifier reads the narrowing of the studio_apps rows, not of another table', () => {
    for (const [what, statement, alias, how] of CASES) assert.equal(classify(statement, alias), how, what);
});
