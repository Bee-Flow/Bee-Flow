// @typecheck
'use strict';
/**
 * Which subscriptions a polling pass looks at, against a real Postgres
 * (PGlite): a healthy one every interval, and one that keeps failing at its
 * own, longer interval, so a sign-in that expired is not asked for again
 * every tick until its owner reconnects.
 * Run: cd server && node --test stores/automationStore/subscriptions.polling.pg.test.js
 */

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const { pgliteDb } = require('../../testUtils/pgliteDb');
const { POLLING_SUBSCRIPTIONS_SQL, PROVIDER_SUBSCRIPTIONS_SQL } = require('./subscriptions');

const { pg } = pgliteDb();

const MINUTE = 60_000;
/** The pass as triggerBus runs it: every minute, failing from 5 failures on, then every 15 minutes. */
const due = async ({ olderThanMs = MINUTE, webhookStaleMs = 15 * MINUTE, failureThreshold = 5, failingPollIntervalMs = 15 * MINUTE, limit = 250, pushOnly = [] } = {}) => (
    await pg.query(POLLING_SUBSCRIPTIONS_SQL, [olderThanMs, webhookStaleMs, failureThreshold, failingPollIntervalMs, limit, pushOnly])
).rows.map((/** @type {{ id: string }} */ r) => r.id);

/**
 * @param {string} id
 * @param {{ mode?: string, polledMinutesAgo?: number | null, pushedMinutesAgo?: number | null, failures?: number }} [row]
 */
async function seed(id, { mode = 'polling', polledMinutesAgo = null, pushedMinutesAgo = null, failures = 0 } = {}) {
    await pg.query(
        `INSERT INTO automation_event_subscriptions (id, mode, last_polled_at, last_push_at, consecutive_failures)
         VALUES ($1, $2,
                 CASE WHEN $3::int IS NULL THEN NULL ELSE NOW() - ($3::int * INTERVAL '1 minute') END,
                 CASE WHEN $4::int IS NULL THEN NULL ELSE NOW() - ($4::int * INTERVAL '1 minute') END,
                 $5)`,
        [id, mode, polledMinutesAgo, pushedMinutesAgo, failures],
    );
}

before(async () => {
    // The columns the query reads.
    await pg.exec(`CREATE TABLE automations (
        id TEXT PRIMARY KEY, user_id TEXT, organization_id TEXT, is_active BOOLEAN, is_draft BOOLEAN, deleted_at TIMESTAMPTZ
    );
    CREATE TABLE users (id TEXT PRIMARY KEY, "organizationId" TEXT);
    CREATE TABLE automation_event_deliveries (subscription_id TEXT NOT NULL);
    CREATE TABLE automation_event_subscriptions (
        provider TEXT DEFAULT 'gmail', event_type TEXT DEFAULT 'mail.new', user_id TEXT DEFAULT 'u',
        cowork_schedule_id TEXT DEFAULT 'cowork', automation_id TEXT,
        id TEXT PRIMARY KEY, mode TEXT NOT NULL DEFAULT 'webhook', last_polled_at TIMESTAMPTZ, last_push_at TIMESTAMPTZ,
        consecutive_failures INTEGER NOT NULL DEFAULT 0)`);
});
after(async () => { await pg.close(); });
beforeEach(async () => { await pg.exec('TRUNCATE automation_event_subscriptions, automation_event_deliveries, users, automations'); });

test('a healthy polling subscription is due after the poll interval, a never-polled one at once', async () => {
    await seed('new');
    await seed('due', { polledMinutesAgo: 2 });
    await seed('just-polled', { polledMinutesAgo: 0 });
    assert.deepStrictEqual(await due(), ['new', 'due']);
});

test('a subscription that keeps failing is polled every 15 minutes, not every tick', async () => {
    await seed('failing-recent', { polledMinutesAgo: 2, failures: 5 });
    await seed('failing-long', { polledMinutesAgo: 9, failures: 400 });
    await seed('failing-due', { polledMinutesAgo: 16, failures: 5 });
    // Below the threshold it is still a hiccup (a rate limit), polled as usual.
    await seed('hiccup', { polledMinutesAgo: 2, failures: 4 });
    assert.deepStrictEqual(await due(), ['failing-due', 'hiccup']);
});

test('the first success puts it back on the normal interval', async () => {
    await seed('recovered', { polledMinutesAgo: 2, failures: 5 });
    assert.deepStrictEqual(await due(), []);
    await pg.exec(`UPDATE automation_event_subscriptions SET consecutive_failures = 0`);
    assert.deepStrictEqual(await due(), ['recovered']);
});

test('a webhook subscription is polled only after its push has been silent, and a failing one at the longer interval too', async () => {
    await seed('pushing', { mode: 'webhook', pushedMinutesAgo: 1, polledMinutesAgo: 30 });
    await seed('silent', { mode: 'webhook', pushedMinutesAgo: 20, polledMinutesAgo: 2 });
    await seed('silent-failing', { mode: 'webhook', pushedMinutesAgo: 20, polledMinutesAgo: 2, failures: 6 });
    await seed('never-pushed', { mode: 'webhook' });
    assert.deepStrictEqual(await due(), ['never-pushed', 'silent']);
});

test('the oldest-considered come first and the window honours the configured bound', async () => {
    for (let i = 0; i < 55; i++) await seed(`s${String(i).padStart(2, '0')}`, { polledMinutesAgo: 100 - i });
    const ids = await due({ limit: 50 });
    assert.strictEqual(ids.length, 50);
    assert.strictEqual(ids[0], 's00');
    assert.strictEqual(ids[49], 's49');
});

test('only current, active owners are polled and push-only events never displace due work', async () => {
    await pg.exec(`INSERT INTO automations VALUES
        ('active', 'u', 'org', TRUE, FALSE, NULL), ('paused', 'u', 'org', FALSE, FALSE, NULL),
        ('draft', 'u', 'org', TRUE, TRUE, NULL), ('trash', 'u', 'org', TRUE, FALSE, NOW()),
        ('moved', 'new', 'org', TRUE, FALSE, NULL);
        INSERT INTO automation_event_subscriptions (id, automation_id, cowork_schedule_id)
            SELECT id, id, NULL FROM automations;
        INSERT INTO automation_event_subscriptions (id, automation_id, cowork_schedule_id, provider, event_type)
            VALUES ('a-push', 'active', NULL, 'approvals', 'approval.requested');`);
    await seed('cowork');
    const ids = await due({ limit: 2, pushOnly: ['approvals:approval.requested'] });
    assert.deepStrictEqual(ids, ['active', 'cowork']);
});

test('two bounded batches reach 500 due subscriptions without overlap', async () => {
    await pg.exec(`INSERT INTO automation_event_subscriptions (id) SELECT 's'||i FROM generate_series(1,500) AS i`);
    const first = await due();
    assert.equal(first.length, 250);
    await pg.query('UPDATE automation_event_subscriptions SET last_polled_at = NOW() WHERE id = ANY($1::text[])', [first]);
    const second = await due();
    assert.equal(second.length, 250);
    assert.equal(new Set([...first, ...second]).size, 500);
});

test('a pending batch waits without taking a polling slot from the next account', async () => {
    await seed('alice');
    await seed('bob');
    await pg.query("INSERT INTO automation_event_deliveries VALUES ('alice')");
    assert.deepStrictEqual(await due(), ['bob']);
    await pg.exec('DELETE FROM automation_event_deliveries');
    assert.deepStrictEqual(await due(), ['alice', 'bob']);
});

test('push candidates are scoped to the live definition and the actual account in one query', async () => {
    await pg.exec(`INSERT INTO users VALUES ('anna', 'red'), ('bo', 'blue');
        INSERT INTO automations VALUES
            ('ok', 'anna', 'red', true, false, NULL),
            ('moved', 'anna', 'blue', true, false, NULL),
            ('paused', 'anna', 'red', false, false, NULL),
            ('other', 'bo', 'blue', true, false, NULL);
        INSERT INTO automation_event_subscriptions (id, automation_id, user_id, cowork_schedule_id)
            SELECT id, id, user_id, NULL FROM automations WHERE user_id IN ('anna', 'bo')`);
    const select = async (/** @type {string} */ org, /** @type {string | null} */ user = null) =>
        (await pg.query(PROVIDER_SUBSCRIPTIONS_SQL, ['gmail', 'mail.new', user, org])).rows.map((/** @type {{id:string}} */ r) => r.id);
    assert.deepStrictEqual(await select('red'), ['ok']);
    assert.deepStrictEqual(await select('blue'), ['other']);
    assert.deepStrictEqual(await select('blue', 'anna'), []);
    assert.deepStrictEqual(await select('red', 'bo'), []);
});

test('Nextcloud Mail reconciles gaps even when newer pushes keep arriving', async () => {
    for (const [i, minutes] of [null, 1, 14, 16].entries()) {
        await seed(String(i), { mode: 'webhook', pushedMinutesAgo: 1, polledMinutesAgo: minutes });
    }
    await pg.exec("UPDATE automation_event_subscriptions SET provider = 'nextcloud'");
    assert.deepStrictEqual(await due(), ['0', '3']);
});

test('active Outlook automations reconcile a missing push without polling healthy inboxes every minute', async () => {
    for (const [i, minutes] of [null, 1, 14, 16].entries()) {
        await seed(String(i), { mode: 'webhook', pushedMinutesAgo: 1, polledMinutesAgo: minutes });
    }
    await pg.exec(`INSERT INTO automations VALUES ('a', 'u', 'org', TRUE, FALSE, NULL);
        UPDATE automation_event_subscriptions SET automation_id = 'a', cowork_schedule_id = NULL, provider = 'msgraph'`);
    await seed('separate', { mode: 'webhook', pushedMinutesAgo: 1 });
    await pg.exec("UPDATE automation_event_subscriptions SET provider = 'msgraph' WHERE id = 'separate'");
    assert.deepStrictEqual(await due(), ['0', '3']);
});
