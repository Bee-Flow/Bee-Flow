'use strict';

/**
 * Which Studio tables the app's building may match, name, count or link (linkedTables.js,
 * datatableSource.listGradedDatatables, builderTools/linkTools.js): only those the person holds a
 * grade on, by the same rule as Studio > Datatables (auth/datatableAccess.js). The link tool, the
 * owner's table list the validation checks against, the description of a link and a data-model save
 * all follow it. A name that is the app's own source is answered as that source.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/linkedTables.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const access = require('../auth/datatableAccess');
const { resolveLinkableDatatable, describeLinkedTables, linkRefusal, linksWithoutGrade } = require('./linkedTables');
const { listOwnerDatatableIds } = require('./datatableSource');
const { applyLinkDatatable } = require('./builderTools/linkTools');

const MEMBER = { userId: 'u1', orgId: 'orgA', organizationId: 'orgA', orgRole: 'member', groupIds: ['grp_sales'] };
const ADMIN = { ...MEMBER, orgRole: 'admin' };
const orgTable = (id, name, over = {}) => ({ id, key: name.toLowerCase().replace(/\W+/g, '_'), name, rowCount: 3, scope_kind: 'org', organization_id: 'orgA', owner_user_id: 'u2', is_published: false, ...over });

// One table per kind of grade, and one the member may not see at all.
const OWN = orgTable('tbl_own000001', 'Facturen', { owner_user_id: 'u1' });
const TO_PERSON = orgTable('tbl_person001', 'Leads');
const TO_GROUP = orgTable('tbl_group0001', 'Offertes');
const PUBLISHED = orgTable('tbl_publish01', 'Prijslijst', { is_published: true });
const HIDDEN = orgTable('tbl_salaris01', 'Salarissen 2026', { rowCount: 12 });
const ROWS = [OWN, TO_PERSON, TO_GROUP, PUBLISHED, HIDDEN];
const GRANTS = {
    tbl_person001: [{ grantee_type: 'user', grantee_id: 'u1', grade: 'viewer' }],
    tbl_group0001: [{ grantee_type: 'group', grantee_id: 'grp_sales', grade: 'editor' }],
};

/** The real grade rule over these rows of the organisation, as `principal`. */
function deps(principal = MEMBER, rows = ROWS) {
    return {
        datatableStore: {
            async listDatatablesForScope(scope) { return scope.kind === 'org' ? rows : []; },
            async listGrantsForTables(ids) { return new Map(ids.map((id) => [id, GRANTS[id] || []])); },
        },
        access: { ...access, async resolveDatatablePrincipalForUser() { return principal; } },
        resolveDatatablePrincipalForUser: async () => principal,
    };
}

test('every kind of grade lets a table through, and no grade keeps it out of every answer', async () => {
    const seen = async (principal) => (await listOwnerDatatableIds('u1', deps(principal))).sort();
    // Owner, a grant to the person, a grant to a group, published to the organisation: in; nothing: out.
    assert.deepEqual(await seen(MEMBER), ['tbl_group0001', 'tbl_own000001', 'tbl_person001', 'tbl_publish01']);
    // An administrator of the organisation holds a grade on every table of it.
    assert.deepEqual(await seen(ADMIN), ROWS.map((t) => t.id).sort());
});

test('the link tool never matches or names a table the owner holds no grade on', async () => {
    for (const ask of [{ datatableId: 'tbl_salaris01' }, { name: 'Salarissen 2026' }, { key: 'salarissen_2026' }, { name: 'Invoices' }]) {
        const r = await resolveLinkableDatatable({ ownerId: 'u1', ...ask }, deps());
        assert.ok(!r.datatable && r.error.startsWith('No Studio table called'), `the same answer as a table that does not exist: ${JSON.stringify(ask)}`);
        assert.doesNotMatch(r.error.split('Tables:')[1], /Salarissen|tbl_salaris01/);
        assert.ok(!r.candidates.some((c) => c.id === 'tbl_salaris01'));
        assert.match(r.error, /"Facturen" \(id tbl_own000001/, 'what the owner may see is still listed');
    }
    assert.equal((await resolveLinkableDatatable({ ownerId: 'u1', name: 'Facturen' }, deps())).datatable.id, 'tbl_own000001');
});

test('a link to a table the owner holds no grade on is described as a missing one: no row count, no kind', async () => {
    const model = { tables: [
        { id: 'tbl_lnk001', key: 'salaris', name: 'Salaris', source: { kind: 'datatable', datatableId: 'tbl_salaris01', mode: 'read' }, fields: [] },
        { id: 'tbl_lnk002', key: 'facturen', name: 'Facturen', source: { kind: 'datatable', datatableId: 'tbl_own000001', mode: 'read' }, fields: [] },
    ] };
    const d = deps();
    d.datatableStore.getDatatable = async (id) => ROWS.find((t) => t.id === id) || null;
    const out = await describeLinkedTables(model, 'u1', d);
    assert.deepEqual([out.get('tbl_lnk001').missing, out.get('tbl_lnk001').rowCount, out.get('tbl_lnk001').managedKind], [true, null, null]);
    assert.deepEqual([out.get('tbl_lnk002').missing, out.get('tbl_lnk002').rowCount], [false, 3]);
});

test('in a builder\'s turn a link is described only when the builder holds a grade on its table too', async () => {
    const model = { tables: [
        { id: 'tbl_lnk001', key: 'salaris', name: 'Salaris', source: { kind: 'datatable', datatableId: 'tbl_salaris01', mode: 'read' }, fields: [] },
        { id: 'tbl_lnk002', key: 'facturen', name: 'Facturen', source: { kind: 'datatable', datatableId: 'tbl_own000001', mode: 'read' }, fields: [] },
    ] };
    const d = deps();
    // The owner administers the organisation (a grade on every table); the builder is a plain member.
    d.access = { ...d.access, async resolveDatatablePrincipalForUser(id) { return id === 'u-owner' ? { ...ADMIN, userId: 'u-owner' } : MEMBER; } };
    const asOwner = await describeLinkedTables(model, 'u-owner', d);
    assert.equal(asOwner.get('tbl_lnk001').missing, false, 'the owner reads it');
    const asBuilder = await describeLinkedTables(model, 'u-owner', d, 'u1');
    assert.deepEqual([asBuilder.get('tbl_lnk001').missing, asBuilder.get('tbl_lnk001').rowCount], [true, null]);
    assert.equal(asBuilder.get('tbl_lnk002').missing, false, 'a table the builder may read is still described');
});

test('a save that links a table its saver may not open is refused by the table\'s name; a kept link stays', async () => {
    const link = (datatableId) => ({ tables: [{ id: 'tbl_lnk001', key: 'salaris', name: 'Salaris', source: { kind: 'datatable', datatableId, mode: 'read' }, fields: [] }] });
    const ids = ['tbl_own000001'];
    const save = (model, before) => linkRefusal({ model, appId: 'app1', ownerId: 'u1', saverId: 'u1' }, { getDataModel: async () => ({ model: before }), listIds: async () => ids });
    const refused = await save(link('tbl_salaris01'), { tables: [] });
    assert.equal(refused.status, 422);
    assert.deepEqual(refused.body.errors, ['table "Salaris" links a Studio table you cannot open: link one of your own Studio tables instead.']);
    assert.doesNotMatch(JSON.stringify(refused.body), /tbl_salaris01/);
    assert.equal(await save(link('tbl_own000001'), { tables: [] }), null, 'a table the saver may open');
    assert.equal(await save(link('tbl_salaris01'), link('tbl_salaris01')), null, 'an unchanged link stays (it reads as missing)');
    assert.deepEqual(linksWithoutGrade(link('tbl_salaris01'), link('tbl_own000001'), new Set(ids)), ['Salaris'], 'a changed link needs the grade again');
    const unknown = await linkRefusal({ model: link('tbl_own000001'), appId: 'app1', ownerId: 'u1', saverId: 'u1' }, { getDataModel: async () => null, listIds: async () => null });
    assert.equal(unknown.status, 503, 'who may open it could not be read: nothing is saved');
});

test('the name of the app\'s own source is answered as that source, not with a list of other tables', async () => {
    const wrap = {
        userId: 'u1',
        dataModel: {
            tables: [{ id: 'tbl_raw001', key: 'klanten', name: 'Klanten', layer: 'raw', fields: [] }],
            connectors: [{ id: 'conn_k1', kind: 'file', name: 'Klantenlijst 2026', load: { target: 'tbl_raw001', strategy: 'full', key: ['id'] } }],
        },
    };
    for (const name of ['Klantenlijst 2026', 'klanten']) {
        const r = await applyLinkDatatable(wrap, { name }, deps());
        assert.match(r.error, /of this app: its rows load into the raw table "Klanten"/, name);
        assert.doesNotMatch(r.error, /Facturen|tbl_own000001/, 'no list of the owner\'s other tables');
        assert.match(r._fixHint, /cannot be shown on a screen of the app yet/);
    }
});
