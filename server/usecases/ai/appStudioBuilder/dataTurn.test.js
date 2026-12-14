'use strict';
/**
 * A turn of the assistant in the Data area as promptAssembly.js builds it (./dataTurn.mts): the
 * view's tool pack instead of the whole menu, the data rules and the digest as the front, the IN
 * VIEW note per turn, and a prompt that names no tool the menu lacks. Outside the Data area the
 * turn is the builder's as before.
 *
 * It also MEASURES the change, with no model call: for five representative data requests, the
 * estimated tokens (characters / 4) of the system text and tool schemas, and of the whole first
 * request, as the builder sends them without and with the data pack. The numbers print as test
 * diagnostics:
 *
 *   cd server && node --require ./testUtils/registerFeatures.js --test usecases/ai/appStudioBuilder/dataTurn.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { queryAiSwitch } = require('../../../appStudio/warehouse/queryAiSwitch.mts');
const { withSwitchCase, SWITCH_CASES, TEST_ORG_ID } = require('../../../appStudio/featureSwitch.testkit.mts');
const { DATA_PACK_MAX_TOOLS } = require('../../../appStudio/dataPack/dataPackView.mts');
const { DATA_RULES } = require('../../../appStudio/dataPack/dataPackPrompt.mts');
const { tokensOf, dataTurnCeiling } = require('../../../appStudio/dataPack/dataTurnBudget.mts');
const { clientDeskDraft } = require('../../../appStudio/dataPack/dataPack.testkit');
const { emptyDefinition } = require('../../../appStudio/componentSpecs');
const { EDITOR_CONTEXT_PREFIX, DRAFT_STATE_PREFIX } = require('./turnLoop');

// No database: the best-effort lookups the assembly makes are stubbed, and the profile read answers a fixed profile.
require('../../../stores/configStore').getConfig = async () => null;
require('../../../stores/automationStore').getAutomationsForUser = async () => [];
require('../../../automation/builderDocumentCatalog').buildDocumentCatalogForUser = async () => [];
require('../../../appStudio/dataPack/focusProfile.mts').focusProfileDeps.read = async () => ({
    index: 2, errors: [], rows: 8412, truncated: false, cap: 100000, leftOut: 0,
    columns: ['invoice_no', 'invoice_date', 'customer_no', 'status', 'amount', 'vat_rate', 'amount_excl'].map((key, i) => ({
        key, type: i === 1 ? 'date' : i >= 4 ? 'number' : 'text', rows: 8412, filled: 8400 - i, empty: i < 4 ? i : null, distinct: 1000 + i,
        min: i >= 4 ? '0.5' : 'a', max: i >= 4 ? '48210' : 'z', top: [], personal: key === 'customer_no' ? 'subject' : null,
    })),
});

const { assembleTurnPrompt } = require('./promptAssembly');

const names = (r) => r.tools.map((t) => t.function?.name || t.name);

/** The turn for `message` with `editorContext`, the assistant in the query editor on (the warehouse with it). */
async function turn(editorContext, message, extra = {}) {
    const before = process.env.STUDIO_WH_ENABLED;
    process.env.STUDIO_WH_ENABLED = '1';
    let out;
    try {
        await withSwitchCase(queryAiSwitch, SWITCH_CASES.find((c) => c.on), async () => {
            const def = emptyDefinition('Client desk');
            out = await assembleTurnPrompt({
                send: () => {}, userId: 'u1', modelId: 'claude-sonnet-5-5', resolvedTier: 'smart',
                draftWrap: { ...clientDeskDraft(), def, orgId: TEST_ORG_ID }, priorSnapshot: null, isApproval: false, planMode: 'auto',
                editorContext, inboundImages: [], modelSupportsVision: true, effectiveMessage: message, ...extra,
            });
        });
    } finally {
        if (before === undefined) delete process.env.STUDIO_WH_ENABLED; else process.env.STUDIO_WH_ENABLED = before;
    }
    return out;
}

/** Five representative data requests, each with where the person is when they ask it. */
const REQUESTS = [
    { what: 'link two tables', context: { dataView: 'tables' }, message: 'Link Invoices to Customers on the customer number' },
    { what: 'clean a column', context: { dataView: 'tables', kind: 'recipeStep', tableId: 'tbl_inv', stepIndex: 2, stepKind: 'derive' }, message: 'Amounts are including VAT, I need them without' },
    { what: 'a measure', context: { dataView: 'models' }, message: 'Revenue per month, with last year next to it' },
    { what: 'unmatched keys', context: { dataView: 'map' }, message: 'Which invoices have no customer?' },
    { what: 'load a file', context: { dataView: 'sources', kind: 'source', sourceId: 'conn_file' }, message: 'Check the mapping of the bookkeeping export' },
];

const frontTokens = (r) => tokensOf(r.sys.length + JSON.stringify(r.tools).length);
const requestTokens = (r) => tokensOf(JSON.stringify(r.messages).length + JSON.stringify(r.tools).length);

test('the Data view gets only its scoped tools; outside it the builder keeps its whole menu', async () => {
    const full = await turn({ screenId: 'scr_1' }, 'Link Invoices to Customers');
    assert.ok(full.tools.length > 60, `${full.tools.length} tools outside the Data area`);
    assert.equal(full.dataView, null);
    assert.ok(full.messages.at(-1).content.includes(DRAFT_STATE_PREFIX));

    const data = await turn({ dataView: 'tables', kind: 'recipeStep', tableId: 'tbl_inv', stepIndex: 2, stepKind: 'derive' }, 'Amounts are including VAT, I need them without');
    assert.equal(data.dataView, 'table');
    assert.deepEqual(names(data).sort(), ['app_get_data_model', 'app_model_shape', 'app_preview_recipe', 'app_propose_column', 'app_propose_model', 'app_query_data', 'app_set_recipe', 'app_upsert_table']);
    assert.ok(data.messages[0].content.startsWith(DATA_RULES));
    assert.match(data.messages[0].content, /t1 Invoices \[tbl_inv · invoices\]/, 'the digest in the front');
    const user = data.messages.at(-1).content;
    assert.ok(user.startsWith(`${EDITOR_CONTEXT_PREFIX}\nIN VIEW data · table t1 Invoices [tbl_inv] · step s3 (derive)`));
    assert.match(user, /c7 amount_excl:number filled 8,394 · distinct 1,006 · 0\.5 to 48210/);
    assert.equal(user.includes(DRAFT_STATE_PREFIX), false, 'no screens in a data turn');
});

test('a data turn names no tool its menu lacks, in every view, and keeps to the ceiling of tools', async () => {
    for (const r of REQUESTS) {
        for (const workMode of [undefined, 'plan', 'discuss']) {
            const t = await turn(r.context, r.message, { workMode });
            assert.ok(t.dataView, r.what);
            assert.ok(t.tools.length <= DATA_PACK_MAX_TOOLS + 1, `${r.what}: ${t.tools.length} tools`);
            const named = [...new Set(JSON.stringify(t.messages).match(/\bapp_[a-z_]+/g) || [])];
            assert.deepEqual(named.filter((n) => !t.toolNameSet.has(n)), [], `${r.what} (${workMode}): named but not offered`);
        }
    }
});

test('example rows in Data are actionable for the owner, never offered to another builder or for a plain schema request', async () => {
    const context = { dataView: 'tables' };
    const message = 'Make a few example tables for this app, linked where they belong, with some example rows in each.';
    const data = await turn(context, message);
    assert.ok(names(data).includes('app_seed_records'));
    assert.match(data.sys, /returned record ids/);
    assert.ok(names(await turn(context, 'Maak een CRM met voorbeeldrijen')).includes('app_seed_records'));
    const builder = await turn(context, message, { draftWrap: { ...clientDeskDraft(), def: emptyDefinition('CRM'), buildRole: 'builder', orgId: TEST_ORG_ID } });
    for (const other of [builder, await turn(context, 'Make CRM tables'), await turn({ dataView: 'sources' }, message)]) {
        assert.ok(!names(other).includes('app_seed_records'));
        assert.doesNotMatch(other.sys, /app_seed_records/);
    }
});

test('the front stays the same bytes between two turns in one view', async () => {
    const a = await turn({ dataView: 'tables' }, 'Which tables have no rows?');
    const b = await turn({ dataView: 'tables' }, 'And which one is the largest?');
    assert.equal(a.messages[0].content, b.messages[0].content);
    assert.equal(JSON.stringify(a.tools), JSON.stringify(b.tools));
});

test('measured: tokens of the front and of the first request, without and with the data pack', async (t) => {
    const rows = [];
    for (const r of REQUESTS) {
        const { dataView: _view, ...outside } = r.context;
        const before = await turn(outside, r.message);
        const after = await turn(r.context, r.message);
        rows.push({ what: r.what, beforeTools: before.tools.length, afterTools: after.tools.length, beforeFront: frontTokens(before), afterFront: frontTokens(after), beforeRequest: requestTokens(before), afterRequest: requestTokens(after) });
    }
    t.diagnostic('request          tools before→after   front (system + tools) before→after   first request before→after (tokens, chars/4)');
    for (const x of rows) t.diagnostic(`${x.what.padEnd(16)} ${String(x.beforeTools).padStart(3)} → ${String(x.afterTools).padEnd(14)} ${String(x.beforeFront).padStart(6)} → ${String(x.afterFront).padEnd(24)} ${String(x.beforeRequest).padStart(6)} → ${x.afterRequest}`);
    for (const x of rows) {
        // Most of the front is the schemas of the tools themselves (the table tool alone is
        // ~1,300 tokens); the rules and the digest are well under 1,000.
        assert.ok(x.afterFront <= 5_000, `${x.what}: front ${x.afterFront} tokens`);
        assert.ok(x.afterRequest <= dataTurnCeiling(), `${x.what}: first request ${x.afterRequest} tokens`);
        assert.ok(x.afterRequest * 10 < x.beforeRequest, `${x.what}: ${x.beforeRequest} → ${x.afterRequest}`);
    }
});
