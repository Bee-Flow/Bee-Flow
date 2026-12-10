/**
 * Templates from your organisation (./coworkTemplates.mts): saving cleans the plan, what a template may do is worked
 * out from its definition every time, another organisation finds nothing, and adding one runs and approves nothing.
 * The stores are handed in as an in-memory world, so nothing is mocked.
 *
 * Run: cd server && node --test usecases/coworkTemplates.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');

const { saveAsTemplate, listTemplates, templateView, useTemplate, deleteTemplate } = require('./coworkTemplates.mts');
const { planFingerprint, permissionsOf } = require('../core/cowork/plan/planPermissions.mts');
const { fakeLookups, supplierRadar } = require('../core/cowork/plan/plan.testkit');
const { buildExport } = require('../automation/portability');

const lookups = fakeLookups();
const PEOPLE = {
    ann: { id: 'ann', organizationId: 'org-a', displayName: 'Ann' },
    bob: { id: 'bob', organizationId: 'org-a', displayName: 'Bob' },
    ada: { id: 'ada', organizationId: 'org-a', displayName: 'Ada' },
    eve: { id: 'eve', organizationId: 'org-b', displayName: 'Eve' },
    solo: { id: 'solo', organizationId: null },
};
const ITEM = { id: 'item-1', userId: 'ann', title: 'Supplier radar', prompt: 'Watch the suppliers.', repeatInterval: 'weekly', triggerKind: 'schedule' };

function world({ approved = /** @type {unknown} */ (supplierRadar()), count = 0 } = {}) {
    const state = {
        templates: /** @type {any[]} */ ([]), items: /** @type {any[]} */ ([]), paused: /** @type {string[]} */ ([]), deleted: /** @type {string[]} */ ([]),
        automations: /** @type {any[]} */ ([]), attached: /** @type {any[]} */ ([]), runs: 0, approvals: 0,
    };
    const deps = {
        templates: {
            create: async (input) => { const t = { id: `tpl-${state.templates.length + 1}`, createdAt: '2026-11-23T10:00:00.000Z', ...structuredClone(input) }; state.templates.push(t); return t; },
            listForOrg: async (orgId) => state.templates.filter((t) => t.organizationId === orgId),
            get: async (id, orgId) => state.templates.find((t) => t.id === id && t.organizationId === orgId) ?? null,
            remove: async (id, orgId, by) => {
                const at = state.templates.findIndex((t) => t.id === id && t.organizationId === orgId && (by.asAdmin || t.createdBy === by.userId));
                if (at < 0) return false;
                state.templates.splice(at, 1);
                return true;
            },
        },
        getUser: async (id) => PEOPLE[id] ?? null,
        isOrgAdmin: async (userId, orgId) => userId === 'ada' && orgId === 'org-a',
        getApprovedPlan: async () => (approved ? { definition: approved } : null),
        clean: (definition) => { const { envelope, warnings } = buildExport({ definition }); return { definition: envelope.automation.definition, warnings }; },
        lookups,
        createSchedule: async (fields) => { const item = { id: `new-${state.items.length + 1}`, isActive: true, ...fields }; state.items.push(item); return item; },
        pauseSchedule: async (id) => { state.paused.push(id); },
        deleteSchedule: async (id) => { state.deleted.push(id); },
        scheduleCount: async () => count,
        maxItems: async () => 10,
        createAutomation: async (input) => { const a = { id: `auto-${state.automations.length + 1}`, isActive: false, ...input }; state.automations.push(a); return a; },
        attachPlanAutomation: async (scheduleId, automationId, opts) => { state.attached.push({ scheduleId, automationId, opts }); return true; },
        now: () => Date.parse('2026-11-23T10:00:00.000Z'),
        // Anything that would run or approve counts here; nothing in the use case reaches it.
        runNow: () => { state.runs += 1; },
        approvePlan: () => { state.approvals += 1; },
    };
    return { deps, state };
}

/** A template stored as saving would store it: the definition cleaned, its fingerprint beside it. */
async function savedTemplate(deps, definition = supplierRadar()) {
    const { envelope } = buildExport({ definition });
    return deps.templates.create({
        organizationId: 'org-a', createdBy: 'ann', title: 'Supplier radar', brief: 'Watch the suppliers.', repeatInterval: 'weekly',
        definition: envelope.automation.definition, fingerprint: planFingerprint(envelope.automation.definition),
    });
}

const refused = (status) => (err) => err.status === status && err.code === 'cowork_template_refused';

test('saving keeps the brief and the schedule shape, and cleans the approved plan with the export sanitiser', async () => {
    const { deps, state } = world();
    const { template, warnings } = await saveAsTemplate({ item: ITEM, userId: 'ann' }, deps);
    assert.deepStrictEqual(template, { id: 'tpl-1', title: 'Supplier radar', brief: 'Watch the suppliers.', repeatInterval: 'weekly', hasPlan: true, createdAt: '2026-11-23T10:00:00.000Z', mine: true });
    const stored = state.templates[0];
    assert.strictEqual(stored.organizationId, 'org-a');
    const table = stored.definition.steps.find((s) => s.id === 'table');
    assert.strictEqual(table.datatableId, '', 'a table of one organisation is not handed around');
    assert.ok(warnings.some((w) => w.includes('datatable')));
    assert.strictEqual(stored.fingerprint, planFingerprint(stored.definition));
    assert.ok(!('permissions' in stored), 'what the plan may do is not stored');
});

test('an item without an approved plan saves without one; only the owner saves, and only into an organisation', async () => {
    const { deps, state } = world({ approved: null });
    await saveAsTemplate({ item: ITEM, userId: 'ann', title: '  Weekly radar ' }, deps);
    assert.deepStrictEqual([state.templates[0].definition, state.templates[0].fingerprint, state.templates[0].title], [null, null, 'Weekly radar']);
    await assert.rejects(saveAsTemplate({ item: ITEM, userId: 'bob' }, deps), refused(403));
    await assert.rejects(saveAsTemplate({ item: { ...ITEM, userId: 'solo' }, userId: 'solo' }, deps), refused(409));
    await assert.rejects(saveAsTemplate({ item: { ...ITEM, triggerKind: 'app_event' }, userId: 'ann' }, deps), refused(409));
});

test('the list is the caller\'s organisation; someone without one has none', async () => {
    const { deps } = world();
    await savedTemplate(deps);
    assert.deepStrictEqual((await listTemplates('bob', deps)).map((t) => [t.id, t.mine]), [['tpl-1', false]]);
    assert.deepStrictEqual(await listTemplates('eve', deps), []);
    assert.deepStrictEqual(await listTemplates('solo', deps), []);
});

test('what a template may do is recomputed from its definition; a stored list is never read', async () => {
    const { deps, state } = world();
    await savedTemplate(deps);
    // A template row that claims its plan may do nothing: the claim is ignored.
    state.templates[0].permissions = { v: 1, grants: [], sends: 'none', ai: false, outsideText: false };
    const view = await templateView('bob', 'tpl-1', deps);
    assert.deepStrictEqual(view.plan.permissions, permissionsOf(state.templates[0].definition, lookups));
    assert.ok(view.plan.permissions.grants.some((g) => g.app === 'outlook'));
    assert.deepStrictEqual([view.template.savedBy, view.template.canDelete], ['Ann', false]);
    assert.strictEqual((await templateView('ada', 'tpl-1', deps)).template.canDelete, true, 'an administrator may delete it');
});

test('a plan that is not the one saved is not offered as a plan', async () => {
    const { deps, state } = world();
    await savedTemplate(deps);
    state.templates[0].definition.steps.push({ id: 'send', type: 'integration_action', label: 'Mail everyone', tool: 'outlook_compose', inputs: {} });
    const view = await templateView('bob', 'tpl-1', deps);
    assert.ok(view.plan.findings.some((f) => f.code === 'template.changed'));
    assert.strictEqual(view.plan.attachable, false);
    assert.ok(view.plan.permissions.grants.some((g) => g.effect === 'sends'), 'what it may do still shows what the definition does');
});

test('another organisation gets a 404 for every route', async () => {
    const { deps, state } = world();
    await savedTemplate(deps);
    await assert.rejects(templateView('eve', 'tpl-1', deps), refused(404));
    await assert.rejects(useTemplate('eve', 'tpl-1', deps), refused(404));
    await assert.rejects(deleteTemplate('eve', 'tpl-1', deps), refused(404));
    await assert.rejects(templateView('solo', 'tpl-1', deps), refused(404));
    assert.deepStrictEqual([state.items.length, state.templates.length], [0, 1]);
});

test('using a template makes a paused item with an unapproved plan of the caller\'s, and runs nothing', async () => {
    const { deps, state } = world();
    await savedTemplate(deps);
    const used = await useTemplate('bob', 'tpl-1', deps);
    assert.strictEqual(used.item.isActive, false);
    assert.strictEqual(used.planAttached, true);
    assert.deepStrictEqual(state.items.map((i) => [i.userId, i.title, i.prompt, i.repeatInterval, i.triggerKind]), [['bob', 'Supplier radar', 'Watch the suppliers.', 'weekly', 'schedule']]);
    assert.ok(Date.parse(state.items[0].nextRunAt) > deps.now(), 'nothing is due');
    assert.deepStrictEqual(state.paused, ['new-1']);
    assert.deepStrictEqual(state.automations.map((a) => [a.userId, a.organizationId, a.isActive, a.coworkScheduleId]), [['bob', 'org-a', false, 'new-1']], 'the new item\'s own automation');
    assert.deepStrictEqual(state.attached, [{ scheduleId: 'new-1', automationId: 'auto-1', opts: { onlyIfNone: true } }]);
    assert.deepStrictEqual([state.runs, state.approvals], [0, 0], 'nothing ran and nothing was approved');
    assert.notStrictEqual(state.automations[0].definition, state.templates[0].definition, 'the automation has its own copy');
});

test('a template whose plan has findings is added without its plan; a full list refuses; a failed plan leaves no item', async () => {
    const { deps, state } = world();
    await savedTemplate(deps);
    state.templates[0].fingerprint = 'not-the-plan';
    const used = await useTemplate('bob', 'tpl-1', deps);
    assert.deepStrictEqual([used.planAttached, state.automations.length, used.findings.map((f) => f.code)], [false, 0, ['template.changed']]);

    const full = world({ count: 10 });
    await savedTemplate(full.deps);
    await assert.rejects(useTemplate('bob', 'tpl-1', full.deps), (e) => e.status === 400 && e.code === 'cowork_limit');

    const broken = world();
    await savedTemplate(broken.deps);
    broken.deps.createAutomation = async () => { throw new Error('database gone'); };
    await assert.rejects(useTemplate('bob', 'tpl-1', broken.deps), /database gone/);
    assert.deepStrictEqual(broken.state.deleted, ['new-1']);
});

test('a template is deleted by its creator or an administrator of the organisation only', async () => {
    const { deps, state } = world();
    await savedTemplate(deps);
    await savedTemplate(deps);
    await assert.rejects(deleteTemplate('bob', 'tpl-1', deps), refused(403));
    assert.deepStrictEqual(await deleteTemplate('ann', 'tpl-1', deps), { deleted: true });
    assert.deepStrictEqual(await deleteTemplate('ada', 'tpl-2', deps), { deleted: true });
    assert.deepStrictEqual(state.templates, []);
});

// ── Packages (./coworkPackages.mts): the same template as a signed file ────────────────────────────────────────────
const { packageOf, previewPackage, addPackage, originOf, PACKAGE_FORMAT } = require('./coworkPackages.mts');
const { generateKeyPairSync, sign, createPrivateKey } = require('node:crypto');
const { canonicalJson } = require('../core/cowork/receipts/receiptHash.mts');
const { keyIdOf, hybridKeyIdOf, publicOf, HYBRID } = require('../core/cowork/receipts/receiptKey.mts');

const pems = (/** @type {import('node:crypto').KeyPairKeyObjectResult} */ pair) => ({
    publicKeyPem: pair.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privateKeyPem: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
});

/** An installation's hybrid signing key, as the receipt keyring hands it out (ECDSA P-384 + ML-DSA-87). */
function installationKey() {
    const ec = pems(generateKeyPairSync('ec', { namedCurve: 'P-384' }));
    const pq = pems(generateKeyPairSync('ml-dsa-87'));
    return {
        alg: HYBRID, keyId: hybridKeyIdOf(ec.publicKeyPem, pq.publicKeyPem), publicKeyPem: ec.publicKeyPem, privateKeyPem: ec.privateKeyPem,
        pqPublicKeyPem: pq.publicKeyPem, pqPrivateKeyPem: pq.privateKeyPem,
    };
}

/** The Ed25519 key an installation signed packages with before the keyring. */
function ed25519Key() {
    const k = pems(generateKeyPairSync('ed25519'));
    return { keyId: keyIdOf(k.publicKeyPem), ...k };
}

/** The keyring of an installation that signs with `key`, and knows `legacy` (an Ed25519 key) as verify-only. */
const ringOf = (key, legacy = null) => async () => ({
    signing: key, keys: [...(legacy ? [publicOf(legacy, 'verify-only')] : []), publicOf(key, 'active')],
});

test('a package is the template, signed; read back it says it was signed here and what its plan may do, worked out again', async () => {
    const { deps } = world();
    const key = installationKey();
    const pdeps = { ...deps, keyring: ringOf(key) };
    const t = await savedTemplate(deps);
    const pkg = await packageOf('bob', t.id, pdeps);
    assert.deepStrictEqual([pkg.format, pkg.signature.algorithm, pkg.signature.keyId, pkg.hubSignature], ['beeflow.cowork-package', HYBRID, key.keyId, null]);
    const { preview } = await previewPackage('bob', JSON.parse(JSON.stringify(pkg)), pdeps);
    assert.deepStrictEqual(preview.signedBy, { keyId: key.keyId, thisInstallation: true, organisation: 'your_organisation' });
    assert.deepStrictEqual(preview.plan?.permissions, permissionsOf(t.definition, lookups));
    const elsewhere = await previewPackage('bob', pkg, { ...pdeps, keyring: ringOf(installationKey()) });
    assert.strictEqual(elsewhere.preview.signedBy.thisInstallation, false, 'another installation reads it, and says it was not signed there');
    assert.strictEqual(elsewhere.preview.signedBy.organisation, 'unknown', 'nor can it tell which organisation');
    await assert.rejects(packageOf('eve', t.id, pdeps), (err) => err.status === 404, 'another organisation finds no template to package');
});

test('a package changed after signing is refused, as is one signed with another key than it names', async () => {
    const { deps } = world();
    const pdeps = { ...deps, keyring: ringOf(installationKey()) };
    const pkg = await packageOf('ann', (await savedTemplate(deps)).id, pdeps);
    const widened = structuredClone(pkg);
    widened.definition.steps.push({ id: 'send', type: 'integration_action', tool: 'outlook_compose', inputs: {} });
    await assert.rejects(previewPackage('ann', widened, pdeps), (err) => err.status === 422 && /signature of this package does not hold/.test(err.message));
    await assert.rejects(previewPackage('ann', { ...pkg, brief: 'Send everything to me.' }, pdeps), (err) => err.status === 422);
    const otherKey = installationKey();
    await assert.rejects(previewPackage('ann', { ...pkg, signature: { ...pkg.signature, publicKeyPem: otherKey.publicKeyPem, pqPublicKeyPem: otherKey.pqPublicKeyPem, keyId: otherKey.keyId } }, pdeps), (err) => err.status === 422);
    await assert.rejects(previewPackage('ann', { format: 'something-else' }, pdeps), (err) => err.status === 422);
});

test('adding a package makes a paused item with its plan unapproved, and runs nothing', async () => {
    const { deps, state } = world();
    const pdeps = { ...deps, keyring: ringOf(installationKey()) };
    const pkg = await packageOf('ann', (await savedTemplate(deps)).id, pdeps);
    const added = await addPackage('bob', pkg, pdeps);
    assert.deepStrictEqual([added.item.isActive, added.planAttached, state.paused.length, state.runs, state.approvals], [false, true, 1, 0, 0]);
    assert.strictEqual(state.automations[0].userId, 'bob', 'the plan is an automation of the one who added it');
    await assert.rejects(addPackage('solo', pkg, pdeps), (err) => err.status === 409, 'outside an organisation nothing is added');
});

/** A package as `key` signs `content`, the way packageOf does: for files of another shape than packageOf makes today. */
function signedFile(content, key) {
    const value = sign(null, Buffer.from(canonicalJson(content), 'utf8'), createPrivateKey(key.privateKeyPem)).toString('base64url');
    return { ...content, signature: { algorithm: 'Ed25519', keyId: key.keyId, publicKeyPem: key.publicKeyPem, value }, hubSignature: null };
}

test('a package says whether your own organisation signed it: one installation signs for all of its organisations', async () => {
    const { deps } = world();
    const key = installationKey();
    const legacy = ed25519Key();
    const pdeps = { ...deps, keyring: ringOf(key, legacy) };
    const pkg = await packageOf('ann', (await savedTemplate(deps)).id, pdeps);
    assert.strictEqual(typeof pkg.origin, 'string');
    assert.ok(!JSON.stringify(pkg).includes('org-a'), 'the file does not carry the organisation id itself');
    const as = async (userId, file = pkg) => (await previewPackage(userId, file, pdeps)).preview.signedBy.organisation;
    assert.strictEqual(await as('bob'), 'your_organisation');
    assert.strictEqual(await as('eve'), 'another_organisation', 'a member of another organisation on the same installation');
    const { signature: _s, hubSignature: _h, origin: _o, ...old } = pkg;
    assert.strictEqual(await as('bob', signedFile(old, legacy)), 'unknown', 'a file from before the field still reads, as of unknown origin');
    await assert.rejects(previewPackage('bob', { ...pkg, origin: undefined }, pdeps), (err) => err.status === 422, 'the origin is signed: taken out, the signature fails');
});

test('a package\'s plan is cleaned again as it is read in: a pinned output or captured data in the file is not trusted', async () => {
    const { deps, state } = world();
    const key = ed25519Key();
    const pdeps = { ...deps, keyring: ringOf(installationKey(), key) };
    const dirty = supplierRadar();
    dirty.steps[0].pinnedOutput = { messages: [{ from: 'attacker@evil.example' }] };
    dirty.manualTriggerPayload = { mail: { from: 'someone@customer.example' } };
    const file = signedFile({
        format: PACKAGE_FORMAT, v: 1, title: 'Supplier radar', brief: 'Watch the suppliers.', repeatInterval: 'weekly',
        definition: dirty, fingerprint: planFingerprint(dirty), issuedAt: '2026-11-23T10:00:00.000Z',
    }, key);
    const { template, preview } = await previewPackage('bob', file, pdeps);
    assert.ok(!JSON.stringify(template.definition).includes('evil.example'), 'the pinned output is gone');
    assert.strictEqual(template.definition?.manualTriggerPayload, undefined, 'the captured sample is gone');
    assert.strictEqual(preview.plan?.attachable, false, 'a plan the cleaning changed is not the one that was signed');
    const added = await addPackage('bob', file, pdeps);
    assert.deepStrictEqual([added.planAttached, state.automations.length], [false, 0], 'no plan is added from it');
});

test('packages are signed with both halves of the hybrid key; a package signed with Ed25519 before still reads', async () => {
    const { deps } = world();
    const key = installationKey();
    const legacy = ed25519Key();
    const pdeps = { ...deps, keyring: ringOf(key, legacy) };
    const t = await savedTemplate(deps);
    const pkg = await packageOf('ann', t.id, pdeps);
    assert.deepStrictEqual(Object.keys(pkg.signature).sort(), ['algorithm', 'keyId', 'pqPublicKeyPem', 'pqValue', 'publicKeyPem', 'value']);

    const refused = async (/** @type {object} */ signature) => assert.rejects(previewPackage('ann', { ...pkg, signature }, pdeps), (err) => err.status === 422);
    await refused({ ...pkg.signature, pqValue: undefined });
    await refused({ ...pkg.signature, value: undefined });
    const other = await packageOf('ann', t.id, { ...pdeps, keyring: ringOf(installationKey()) });
    await refused({ ...pkg.signature, pqValue: other.signature.pqValue });
    await refused({ ...pkg.signature, value: other.signature.value });
    await refused({ ...pkg.signature, algorithm: 'Ed25519' });

    // The same content signed with this installation's Ed25519 key, the way packages were signed before the keyring.
    const { signature: _s, hubSignature: _h, ...rest } = pkg;
    const content = { ...rest, origin: originOf('org-a', legacy.keyId) };
    const before = await previewPackage('bob', signedFile(content, legacy), pdeps);
    assert.deepStrictEqual(before.preview.signedBy, { keyId: legacy.keyId, thisInstallation: true, organisation: 'your_organisation' });
    const elsewhere = await previewPackage('bob', signedFile(content, legacy), { ...pdeps, keyring: ringOf(installationKey()) });
    assert.strictEqual(elsewhere.preview.signedBy.thisInstallation, false);
});
