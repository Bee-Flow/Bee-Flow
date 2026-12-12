'use strict';

/**
 * The delivery of a report (PGlite): every recipient gets their own mail, read under their own role
 * and row rules; an address outside the organisation, a person who may not see the screen and a
 * person who switched the reports off get nothing; the result and the audit line hold counts and no
 * address; with the switch off, or not as the owner, nothing is sent.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { openMeasureWorld, measureModel } = require('../../../testUtils/measureWorld.testkit');
const { runSendView } = require('./send_view.mts');
const { withSwitch, withEnv, measureReadDeps } = require('../../../testUtils/reportSwitch.testkit');

/** @type {any} */
let world;
const APP = { id: 'app-1', userId: 'u1', organizationId: 'org-1', name: 'Sales' };
const ORG_PEOPLE = { 'manager@org.test': 'u2', 'member@org.test': 'u3', 'staff@org.test': 'u4' };
const ROLES = { u1: 'owner', u2: 'manager', u3: 'member', u4: 'member' };

const DEFINITION = {
    screens: [{
        id: 'overview', name: 'Overview', sections: [{ id: 's1', children: [
            { id: 'n1', type: 'stat', props: { title: 'Revenue', source: { kind: 'measures', measures: ['revenue'] } } },
            { id: 'n2', type: 'stat', props: { title: 'Paid', source: { kind: 'measures', measures: ['paid_revenue'], filters: [{ field: 'status', op: 'eq', value: 'paid' }] } } },
            { id: 'n3', type: 'chart', props: { title: 'By filter bar', source: { kind: 'measures', measures: ['revenue'], filters: [{ field: 'status', op: 'eq', value: { kind: 'formula', expr: 'ui.status' } }] } } },
            { id: 'n4', type: 'chart', visibleToRoles: ['manager'], props: { title: 'Salaries', source: { kind: 'measures', measures: ['salary_total'] } } },
        ] }],
    }, { id: 'secret', name: 'Secret', visibleToRoles: ['manager'], sections: [] }],
    actions: {},
};

before(async () => {
    // Orders of a member are their own: two people with different row rules read different numbers.
    const model = measureModel();
    const orders = model.tables.find((t) => t.key === 'orders');
    orders.access = { default: 'none', roles: { manager: { read: 'all', create: true, update: 'all', delete: 'all' }, member: { read: 'own', create: true, update: 'own', delete: 'own' } } };
    world = await openMeasureWorld({ model, rows: {
        ...require('../../../testUtils/measureWorld.testkit').ROWS,
        orders: [
            { id: 'o1', amount: 100, cost: 60, status: 'paid', ordered_on: '2026-01-05', customer: 'cus_a', created_by: 'u2' },
            { id: 'o2', amount: 50, cost: null, status: 'open', ordered_on: '2026-01-20', customer: 'cus_a', created_by: 'u3' },
            { id: 'o3', amount: 200, cost: 120, status: 'paid', ordered_on: '2026-02-03', customer: 'cus_b', created_by: 'u3' },
        ],
    } });
});
after(async () => { await world.close(); });

const measureDeps = () => measureReadDeps(world, { timeZone: async () => 'UTC' });

const recipientDeps = (over = {}) => ({
    memberIdByEmail: async (_org, email) => ORG_PEOPLE[email] ?? null,
    getUser: async (id) => ({ id, email: Object.keys(ORG_PEOPLE).find((e) => ORG_PEOPLE[e] === id), preferredLocale: 'en', status: 'active', organizationId: 'org-1' }),
    isActive: () => true,
    audienceOf: async () => ({ userGroups: [], orgIds: ['org-1'] }),
    canOpen: async () => true,
    roleOf: async (_app, id) => ROLES[id] ?? null,
    sees: (o, role) => !Array.isArray(o?.visibleToRoles) || o.visibleToRoles.length === 0 || o.visibleToRoles.includes(role),
    withAttributes: async (viewer) => viewer,
    optedOut: async () => new Set(),
    ...over,
});

function deps(sent, over = {}) {
    const audits = [];
    return {
        audits,
        deps: {
            recipientDeps: () => recipientDeps(over.recipients),
            findMailbox: () => ({ id: 'conn_1', kind: 'mailbox' }),
            translate: async (_l, key, vars = {}) => `${key} ${JSON.stringify(vars)}`,
            send: async (_app, _c, mail) => { sent.push(mail); return 'sent'; },
            baseUrl: () => 'https://bee.test',
            sees: (o, role) => !Array.isArray(o?.visibleToRoles) || o.visibleToRoles.length === 0 || o.visibleToRoles.includes(role),
            refuse: () => {},
            measureDeps: measureDeps(),
            audit: async (...args) => { audits.push(args); },
            lastDelivered: async () => (over.last ?? null),
            markDelivered: async () => {},
            now: () => 1_000_000_000,
            ...over.step,
        },
    };
}

const STEP = { kind: 'send_view', connectorId: 'conn_1', screenId: 'overview', content: 'screen', recipients: ['manager@org.test', 'member@org.test'] };
const OWNER_CTX = { role: 'owner', viewer: { id: 'u1' } };
const run = (app, step, ctx, d) => runSendView({ ...app, publishedDefinition: DEFINITION }, world.model, step, ctx, d);

test('two members with different row rules get different mails, each with their own numbers', () => withSwitch(true, async () => {
    const sent = [];
    const { deps: d } = deps(sent);
    const out = await run(APP, STEP, OWNER_CTX, d);
    assert.equal(out.ok, true);
    assert.equal(out.result.sent, 2);
    const manager = sent.find((m) => m.to[0] === 'manager@org.test');
    const member = sent.find((m) => m.to[0] === 'member@org.test');
    assert.match(manager.text, /Revenue: €350/);
    assert.match(member.text, /Revenue: €250/, 'the member reads only their own orders');
    assert.notEqual(manager.text, member.text);
    assert.match(manager.text, /Salaries|Salary/, 'the manager sees the visual their role shows');
    assert.doesNotMatch(member.text, /Salar/, 'the member does not');
    assert.match(manager.text, /https:\/\/bee\.test\/app\/studio\/apps\/app-1/);
}));

test('a visual whose numbers depend on the screen\'s own filters is left out and the mail says so', () => withSwitch(true, async () => {
    const sent = [];
    const out = await run(APP, STEP, OWNER_CTX, deps(sent).deps);
    assert.equal(out.ok, true);
    assert.doesNotMatch(sent[0].text, /By filter bar/);
    assert.match(sent[0].text, /some_not_included/);
}));

test('no row of the report and no split is in a mail: totals only', () => withSwitch(true, async () => {
    const sent = [];
    await run(APP, STEP, OWNER_CTX, deps(sent).deps);
    for (const mail of sent) assert.doesNotMatch(mail.text + mail.html, /Alpha|Bravo|north|south|ord_/);
}));

test('people who are not members, who may not see the screen, or who opted out get nothing; the result counts and names nobody', () => withSwitch(true, async () => {
    const sent = [];
    const { deps: d, audits } = deps(sent, { recipients: { optedOut: async () => new Set(['u4']) } });
    const out = await run(APP, { ...STEP, recipients: ['manager@org.test', 'outsider@elsewhere.test', 'staff@org.test', 'member@org.test'] }, OWNER_CTX, d);
    assert.equal(out.result.sent, 2);
    assert.deepEqual(out.result.reasons, { not_member: 1, opted_out: 1 });
    assert.deepEqual(sent.map((m) => m.to[0]).sort(), ['manager@org.test', 'member@org.test']);
    assert.ok(!JSON.stringify(out).includes('elsewhere'), 'no address in the result');
    assert.ok(!JSON.stringify(audits).includes('@'), 'no address in the audit line');
    assert.equal(audits[0][0], 'studio_app_report_delivered');
    // A screen only the manager role sees: the member is left out, not sent an empty mail.
    const secret = await run(APP, { ...STEP, screenId: 'secret' }, OWNER_CTX, deps([]).deps);
    assert.deepEqual(secret.result.reasons, { no_screen: 2 }, 'the member cannot see it, and nothing on it is a number for the manager');
}));

test('an address is never sent to twice and the number of recipients is capped by the installation', () => withSwitch(true, async () => {
    await withEnv({ STUDIO_REPORT_DELIVERY_MAX_RECIPIENTS: '1' }, async () => {
        const sent = [];
        const out = await run(APP, { ...STEP, recipients: ['manager@org.test', 'MANAGER@org.test', 'member@org.test'] }, OWNER_CTX, deps(sent).deps);
        assert.equal(sent.length, 1);
        assert.deepEqual(out.result.reasons, { over_cap: 1 });
    });
}));

test('the same report to the same people is not delivered again inside the shortest interval; a threshold is not held back by it', () => withSwitch(true, async () => {
    const sent = [];
    const recent = { last: 1_000_000_000 - 10 * 60_000 };
    const held = await run(APP, STEP, OWNER_CTX, deps(sent, recent).deps);
    assert.deepEqual([held.ok, held.result.sent, held.result.reasons], [true, 0, { too_soon: 1 }]);
    assert.equal(sent.length, 0);
    await withEnv({ STUDIO_REPORT_DELIVERY_MIN_INTERVAL_MINUTES: '5' }, async () => { assert.equal((await run(APP, STEP, OWNER_CTX, deps(sent, recent).deps)).result.sent, 2, 'a shorter interval has passed'); });
    const ctx = { ...OWNER_CTX, trigger: { kind: 'measureThreshold', measureThreshold: { measure: 'salary_total', name: 'Salary total', op: 'gt', limit: 100 } } };
    assert.equal((await run(APP, { ...STEP, content: 'threshold', screenId: undefined }, ctx, deps([], recent).deps)).result.sent, 1);
}));

test('with the switch off nothing is read and nothing is sent', () => withSwitch(false, async () => {
    const sent = [];
    const out = await run(APP, STEP, OWNER_CTX, deps(sent).deps);
    assert.equal(out.ok, false);
    assert.equal(out.code, 'report_delivery_off');
    assert.equal(sent.length, 0);
}));

test('only the owner\'s own run delivers, and only through a mailbox of the app', () => withSwitch(true, async () => {
    const sent = [];
    assert.equal((await run(APP, STEP, { role: 'member', viewer: { id: 'u3' } }, deps(sent).deps)).code, 'owner_only');
    assert.equal((await run(APP, STEP, { role: 'owner', viewer: { id: 'someone-else' } }, deps(sent).deps)).code, 'owner_only');
    assert.equal((await run(APP, STEP, OWNER_CTX, deps(sent, { step: { findMailbox: () => null } }).deps)).code, 'no_mailbox');
    assert.equal((await run(APP, { ...STEP, screenId: 'ghost' }, OWNER_CTX, deps(sent).deps)).code, 'screen_gone');
    assert.equal(sent.length, 0);
}));

test('a threshold mail names the measure and gives each person their own value, and nothing to a person who may not see the measure', () => withSwitch(true, async () => {
    const sent = [];
    const ctx = { ...OWNER_CTX, trigger: { kind: 'measureThreshold', measureThreshold: { measure: 'salary_total', name: 'Salary total', op: 'gt', limit: 100 } } };
    const out = await run(APP, { ...STEP, content: 'threshold', screenId: undefined }, ctx, deps(sent).deps);
    assert.equal(out.ok, true);
    assert.deepEqual(sent.map((m) => m.to[0]), ['manager@org.test'], 'the member may not see salaries: no mail at all');
    assert.match(sent[0].text, /salary_total: 7,000/);
    assert.deepEqual(out.result.reasons, { no_screen: 1 });
    const bare = await run(APP, { ...STEP, content: 'threshold' }, OWNER_CTX, deps([]).deps);
    assert.equal(bare.code, 'no_threshold');
}));

test('one failing send does not stop the others, and the daily allowance stops the rest', () => withSwitch(true, async () => {
    const sent = [];
    let n = 0;
    const out = await run(APP, { ...STEP, recipients: ['manager@org.test', 'member@org.test', 'staff@org.test'] }, OWNER_CTX, deps(sent, { step: { send: async (_a, _c, mail) => { n += 1; if (n === 1) throw new Error('smtp'); sent.push(mail); return n === 2 ? 'limit' : 'sent'; } } }).deps);
    assert.equal(out.ok, true);
    assert.equal(out.result.sent, 0);
    assert.deepEqual(out.result.reasons, { send_failed: 3 });
}));
