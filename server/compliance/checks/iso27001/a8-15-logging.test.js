'use strict';

/**
 * ISO27001-A.8.15-logging — on the 'default' bucket the org-scoped ledgers
 * include the rows written without an organisation (loginAudit writes NULL
 * for org-less accounts and unknown identifiers), so a single-tenant install
 * does not warn forever. Events belonging to another organisation and
 * simulation traffic must never prove activity or retention for this one.
 *
 * Against a real Postgres: the boot ladder's schema on PGlite
 * (testUtils/pgliteTemplate.js ladderPglite) behind db.js's pool.
 *
 * Run: cd server && node --test compliance/checks/iso27001/a8-15-logging.test.js
 */

const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');

const { usePglitePool } = require('../../../testUtils/pglitePool');
const { ladderPglite } = require('../../../testUtils/pgliteTemplate');

const { pg, close } = usePglitePool(ladderPglite());
const check = require('./a8-15-logging');
const gdpr = require('../gdpr/art32-access-logging');
const retention = require('../aia/art26-6-log-retention');

after(close);
beforeEach(() => pg.exec('DELETE FROM access_audit_log; DELETE FROM integration_activity_log; DELETE FROM guardrail_events'));

let seq = 0;
/** @param {string | null} org @param {string} [action] */
const signIn = (org, action = 'login_succeeded') => pg.query(
    "INSERT INTO access_audit_log (id, action, target_type, target_id, organization_id, created_at) VALUES ($1, $2, 'user', 'u1', $3, NOW() - INTERVAL '10 days')",
    [`a${++seq}`, action, org]);
/** @param {string | null} org */
const integrationEvent = (org) => pg.query(
    "INSERT INTO integration_activity_log (organization_id, tool_name, timestamp) VALUES ($1, 'nextcloud_list_files', NOW() - INTERVAL '10 days')", [org]);
/** @param {string | null} org */
const guardrailEvent = (org) => pg.query(
    "INSERT INTO guardrail_events (organization_id, violation_type, timestamp) VALUES ($1, 'pii', NOW() - INTERVAL '10 days')", [org]);

// Sign-ins exist only as rows without an organisation; the other ledgers are live for org-a and the default bucket.
async function liveExceptOrglessAuth() {
    for (const org of ['default', 'org-a']) await integrationEvent(org);
    await guardrailEvent('org-b');
    await guardrailEvent(null);
    for (let i = 0; i < 5; i++) await signIn(i % 2 ? null : '');
}

test("the default bucket counts the org-less sign-ins and passes", async () => {
    await liveExceptOrglessAuth();
    const r = await check.evaluate('default');
    assert.equal(r.status, 'pass');
    assert.equal(r.evidence.authentication_recent_events, 5);
    assert.equal(r.evidence.access_audit_log_span_days, 10);
});

test('a tenant can demonstrate logging only with its own events', async () => {
    await liveExceptOrglessAuth();
    await signIn('org-b');
    const r = await check.evaluate('org-a');
    assert.equal(r.status, 'warn', 'org-less sign-ins and another tenant\'s are not org-a\'s');
    assert.equal(r.evidence.authentication_recent_events, 0);
    assert.equal(r.evidence.integration_recent_events, 1, 'only org-a\'s integration row');
    assert.equal(r.evidence.guardrail_recent_events, 0);
    assert.equal(r.evidence.guardrail_log_span_days, null);
    assert.match(r.details, /authentication log/);

    await signIn('org-a');
    assert.equal((await check.evaluate('org-a')).status, 'warn');
    await guardrailEvent('org-a');
    assert.equal((await check.evaluate('org-a')).status, 'pass');
});

test('only sign-in actions count as authentication events', async () => {
    await liveExceptOrglessAuth();
    await signIn('org-a', 'role_changed');
    assert.equal((await check.evaluate('org-a')).evidence.authentication_recent_events, 0);
    await signIn('org-a', 'login_failed');
    assert.equal((await check.evaluate('org-a')).evidence.authentication_recent_events, 1);
});

test('an install with no events at all says none of the three ledgers recorded any', async () => {
    const r = await check.evaluate('org-a');
    assert.equal(r.status, 'warn');
    assert.equal(r.evidence.integration_log_span_days, null);
    assert.match(r.details, /None of the three security ledgers/);
});

test('live guardrail evidence is attributed consistently across seven days, thirty days and six months', async () => {
    await pg.exec(`
        INSERT INTO users (id, username, "organizationId") VALUES ('member-a', 'member-a', 'org-a');
        INSERT INTO guardrail_events (organization_id, user_id, violation_type, is_dry_run, timestamp) VALUES
            ('org-b', 'member-a', 'pii', false, NOW() - INTERVAL '220 days'),
            ('org-b', 'member-a', 'pii', false, NOW()),
            ('org-a', 'member-a', 'pii', true, NOW() - INTERVAL '250 days'),
            ('org-a', 'member-a', 'pii', true, NOW());
    `);
    assert.equal((await retention.evaluate('org-b')).status, 'pass');
    assert.equal((await retention.evaluate('org-a')).status, 'not_applicable');
    assert.equal((await gdpr.evaluate('org-a')).status, 'warn');
    assert.equal((await check.evaluate('org-a')).evidence.guardrail_recent_events, 0);

    await pg.exec(`
        INSERT INTO guardrail_events (organization_id, user_id, violation_type, timestamp) VALUES
            ('', 'member-a', 'pii', NOW() - INTERVAL '10 days'), (NULL, 'member-a', 'pii', NOW());
    `);
    const gdprResult = await gdpr.evaluate('org-a');
    assert.equal(gdprResult.status, 'pass');
    assert.equal(gdprResult.evidence.events_last_7d, 1);
    assert.equal((await check.evaluate('org-a')).evidence.guardrail_recent_events, 2);
    const ai = await retention.evaluate('org-a');
    assert.equal(ai.status, 'warn');
    assert.equal(ai.evidence.guardrail_log_span_days, 10);
    assert.equal((await gdpr.evaluate('default')).evidence.events_last_7d, 0);
});
