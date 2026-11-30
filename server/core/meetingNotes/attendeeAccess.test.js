// @typecheck
'use strict';
/**
 * Who an imported meeting note is shared with: everyone invited who is an
 * active member of the owner's organisation, matched on the Entra object id,
 * the account e-mail, and through Microsoft Graph on a distribution list's
 * members or an alias. Never the owner, never outside the organisation.
 *
 * Run: cd server && node --test core/meetingNotes/attendeeAccess.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveAttendeeUsers, participantsOf } = require('./attendeeAccess.mts');

// orgA's directory: object id or e-mail → user id.
const ORG = {
    oids: { 'oid-ann': 'ann', 'oid-bob': 'bob', 'oid-cas': 'cas', 'oid-owner': 'owner' },
    emails: { 'dee@firm.test': 'dee', 'owner@firm.test': 'owner' },
};
/** @param {string} orgId @param {{ objectIds?: string[], emails?: string[] }} who */
const findOrgMembersByIdentity = async (orgId, { objectIds = [], emails = [] }) => (orgId !== 'orgA' ? [] : [
    ...objectIds.map((o) => ORG.oids[/** @type {'oid-ann'} */ (o)]),
    ...emails.map((e) => ORG.emails[/** @type {'dee@firm.test'} */ (e)]),
].filter(Boolean));

/** @param {Record<string, unknown>} answers path fragment → Graph answer */
const graph = (answers) => {
    /** @type {string[]} */
    const asked = [];
    return {
        asked,
        /** @param {string} path */
        graphGet: async (path) => {
            asked.push(path);
            const hit = Object.keys(answers).find((k) => decodeURIComponent(path).includes(k));
            if (hit && answers[hit] instanceof Error) throw answers[hit];
            return /** @type {any} */ (hit ? answers[hit] : { value: [] });
        },
    };
};

test('object id first, then e-mail; the owner and strangers are left out', async () => {
    const ids = await resolveAttendeeUsers({
        ownerId: 'owner', orgId: 'orgA',
        attendees: [{ objectId: 'OID-ANN' }, { objectId: 'oid-owner' }, { email: 'Dee@Firm.test' }, { email: 'owner@firm.test' }, { objectId: 'oid-unknown' }],
    }, { findOrgMembersByIdentity });
    assert.deepEqual(ids.sort(), ['ann', 'dee']);
});

test('a distribution list is expanded to its members inside the organisation', async () => {
    const g = graph({
        "mail eq 'team@firm.test'": { value: [{ id: 'grp1' }] },
        'groups/grp1/transitiveMembers': { value: [{ id: 'oid-bob' }, { id: 'oid-cas' }, { id: 'oid-outsider' }] },
    });
    const ids = await resolveAttendeeUsers({ ownerId: 'owner', orgId: 'orgA', attendees: [{ email: 'team@firm.test' }] },
        { findOrgMembersByIdentity, graphGet: g.graphGet });
    assert.deepEqual(ids.sort(), ['bob', 'cas']);
});

test('an alias is matched through the proxy addresses of its owner', async () => {
    const g = graph({ "smtp:ann.alias@firm.test": { value: [{ id: 'oid-ann' }] } });
    const ids = await resolveAttendeeUsers({ ownerId: 'owner', orgId: 'orgA', attendees: [{ email: 'ann.alias@firm.test' }] },
        { findOrgMembersByIdentity, graphGet: g.graphGet });
    assert.deepEqual(ids, ['ann']);
});

test('a refused directory lookup stops the Graph part and keeps what was matched', async () => {
    const g = graph({ "mail eq 'x@firm.test'": new Error('Forbidden') });
    const ids = await resolveAttendeeUsers({
        ownerId: 'owner', orgId: 'orgA', attendees: [{ email: 'x@firm.test' }, { email: 'y@firm.test' }, { objectId: 'oid-ann' }],
    }, { findOrgMembersByIdentity, graphGet: g.graphGet });
    assert.deepEqual(ids, ['ann']);
    assert.equal(g.asked.length, 1, 'no second lookup after the refusal');
});

test('no organisation, nobody', async () => {
    assert.deepEqual(await resolveAttendeeUsers({ ownerId: 'o', orgId: null, attendees: [{ objectId: 'oid-ann' }] }, { findOrgMembersByIdentity }), []);
});

test('Teams participants carry their object id and sign-in name', () => {
    assert.deepEqual(participantsOf({ participants: { attendees: [
        { upn: 'Ann@firm.test', identity: { user: { id: 'OID-ANN', displayName: 'Ann' } } },
        { identity: { phone: { id: '+31' } } },
    ] } }), [{ objectId: 'oid-ann', email: 'ann@firm.test', displayName: 'Ann' }]);
    assert.deepEqual(participantsOf(null), []);
});
