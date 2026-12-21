/** The same saved tests are available in the builder and over MCP. Keep their vocabulary together. */
import { TEST_KIND_NAMES } from '../appTests/kinds.mts';
import { MAX_FILTER, TEST_STATUSES } from '../appTests/testTypes.mts';
import { componentJourneyFields } from './componentJourneySchema.mts';

const text = { type: 'string' };
const object = { type: 'object' };
const flag = { type: 'boolean' };
const count = { type: 'integer', minimum: 0 };
const strings = { type: 'array', items: text };
const rows = { type: 'array', items: object };
const kind = { ...text, enum: [...TEST_KIND_NAMES] };
const status = {
    ...text, enum: [...TEST_STATUSES, 'issues'],
    description: 'Current status. Use issues for the last failed, error or infra results, including those from before a change.',
};
const filter = { ...strings, minItems: 1, maxItems: MAX_FILTER };
const compact = { ...flag, description: 'Return a concise result for large suites.' };

const offset = { ...count, description: 'With compact, pass nextOffset to read the next 50 matching tests.' };
export const listTestsSchema = { ...object, properties: { kind, status, compact, offset } };
export const runTestsSchema = {
    ...object, properties: {
        tier: { ...text, enum: ['fast', 'full'] },
        only: { ...filter, description: 'Test ids (preferred) or names. All must match.' },
        names: filter, actionIds: filter, kind, status, compact,
        expectVersion: { ...count, description: 'Require this definitionVersion from app_list_tests.' },
        expectReleaseId: { ...text, description: 'Require this releaseId from app_list_tests, including the test data and policies.' },
    },
};

const rowCheck = { ...object, properties: { rows, columns: strings, ordered: flag }, required: ['rows'] };
const total = { ...object, properties: { column: text, by: text, is: { anyOf: [{ type: 'number' }, object] } }, required: ['column', 'is'] };
const dataChecks = {
    ...object, minProperties: 1, properties: {
        rows: rowCheck, rejects: rowCheck, inserted: count, rejected: count, count,
        totals: { type: 'array', items: total }, hidden: strings,
    },
};
const expectation = { ...object, properties: { path: text, op: text, value: {} }, required: ['path', 'op'] };
const write = {
    ...object, properties: { table: text, event: { ...text, enum: ['create', 'update', 'delete'] }, values: object, row: text },
    required: ['table', 'event'],
};
const read = { ...object, properties: { where: object, count }, required: ['count'] };
const probe = { ...object, properties: { as: text, table: text, read }, required: ['as', 'table', 'read'] };
const journey = {
    type: 'array', maxItems: 50,
    description: 'Use click, fill with value, or waitFor with node or text. Name screen controls by node id, component controls by accessible name (8 steps max). Screens also support pickFiles with fixture filenames and download with the expected ZIP name.',
    items: { ...object, properties: {
        ...componentJourneyFields.journey.items.properties,
        pickFiles: text, files: { ...strings, minItems: 1, maxItems: 25 }, download: text, name: text,
    } },
};
const spec = {
    ...object, properties: {
        scope: object, mock: object, as: { ...text, description: 'persona:<key>' },
        given: { ...object, description: 'Test rows grouped by table.' }, write,
        probes: { type: 'array', items: probe, maxItems: 50 },
        viewport: componentJourneyFields.viewport, journey, reach: flag, baseline: flag,
        values: object, mocks: object, nodeId: text, input: rows, query: object,
        expect: { anyOf: [{ type: 'array', items: expectation }, dataChecks] },
    },
};
const target = { ...object, properties: { actionId: text, triggerId: text, screenId: text, component: text, source: text, table: text, measure: text } };
export const upsertTestSchema = {
    ...object, properties: {
        kind, target, name: { ...text, minLength: 1, maxLength: 80 }, spec,
        intent: { ...text, maxLength: 300, description: 'One sentence describing what this guards in business terms.' },
        expectRevision: { ...count, description: 'Require this test revision. Use 0 for create only.' },
        characterise: { ...flag, description: 'Pin current behaviour before a change.' },
    },
    required: ['kind', 'target', 'name', 'spec'],
};

export const listTestsDescription = 'Read tests, targets, status, revision and coverage before editing. A stale result is not_run with previousStatus. Compact mode skips the editor catalog. Only a human-confirmed intent counts towards coverage.';
export const runTestsDescription = 'Test the latest saved draft in isolation. External reads require mocks and no mail is sent. Fast (default) checks impacted, new, changed or previously unsuccessful tests. Full checks all tests. Filters intersect and replace impact selection. Use status "issues" to retry. Check verdict, selection, summary and failures. Only "passed" is green. Compact mode returns diagnostics and retry ids without step payloads.';
export const upsertTestDescription = [
    'Save or extend a test by kind, target and name. Preserve existing checks and inputs. A person confirms intent in Tests.',
    'For action, use target {actionId} and spec {scope?,mock?,as?,given?,expect:[{path,op,value?}]} as in app_save_test.',
    'For trigger, use {triggerId} and {write,as?,given?,expect} with path "fired" for the count.',
    'For screen, use {screenId} and {as?,viewport?,journey?,mock?,given?,reach?,baseline?,expect}. Check screen.shown, dom.text or dom.node.<id>.exists. Group mocks by action id.',
    'For public, use {actionId} or {screenId} as a visitor. Omit as and reach. For access, use {} and {probes?}.',
    'For component, use {component} and {values,mocks?,nodeId?,journey?,viewport?,expect}. Check text, calls, errors or {path:"layout",op:"fits"}. Test every code component you make.',
    'For load, use {source} and {input,expect:{inserted?,rejected?,rows?,rejects?}}. For recipe, use {table} and {given,expect:{count?,rows?,totals?}}. Both require the owner.',
    'For measure, use {measure} and {as?,given?,query?,expect:{rows?,hidden?}}. Compute expected values independently.',
].join(' ');
