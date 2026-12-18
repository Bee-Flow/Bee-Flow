/**
 * A fixed answer for an AI step in a test run (app_run_action / app_run_tests `mock`).
 *
 * The mock is the MODEL'S ANSWER, not the step's result: the step's own pure post-processing
 * still runs on it (schema coercion, row slicing, markdown conversion), so a schema or prompt
 * change makes a test fail exactly where a real run would differ.
 *
 *   ai_generate (text)        string or { text }       → { text, citations: [] } (+ markdownToHtml)
 *   ai_generate (structured)  object                   → coerceRowToFields(answer, the step's schema)
 *   ai_extract                { rows }, array, object  → { rows, count, written: 0, incomplete, ... }
 *   kb_query                  array or { results }     → { results, count }
 *   dataset_query             anything                 → as is
 *   await_approval            "approved" | "rejected" | "expired" | "cancelled", or { decision,
 *                             reason?, answers?, decidedBy?, decidedByName? } → the decision
 *                             (mockDecision.mts; without a mock a test run takes "approved")
 *   http_request              { status?, body } or the body → { status, body }; a status outside
 *                             200-299 fails the step with http_status (a GET too: a test never calls)
 *   ai_browse                 text or { answer, visitedUrls? } → { answer, truncated, visitedUrls }
 *   kb_log_query, sanctions_screen  anything → as is (the rows of the log, the screening result)
 *   any                     { "$error": text, "$code"?, "$retryable"? } → the step fails
 *   any                       { "$sequence": [answer | {$error…}, …] } → one answer per
 *                             attempt of a step with `retry` (the last one repeats)
 *
 * A mocked step never writes (writeTo is not applied), never reads files, a knowledge base or a
 * model, and never reaches the executor, so it costs no AI budget and no run budget.
 */

import { createRequire } from 'node:module';
import { stepPaths } from '../sequenceWalk.mts';
import type { StepPath, StepResult } from '../sequenceWalk.mts';
import { MOCKABLE_KINDS } from '../mcpRunActionPolicy.mts';
import { formatBytes, scopeBodyLimit } from '../runBodyLimit.mts';
import { sourceReport } from '../aiSourceReport.mts';
import { mockDecision } from './mockDecision.mts';

export { defaultMockOf } from './mockDecision.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
type SchemaField = { name: string; required?: boolean };

export type MockHelpers = {
    normalizeSchemaFields: (fields: unknown) => SchemaField[];
    coerceRowToFields: (row: unknown, fields: SchemaField[]) => Obj;
    markdownToHtml: (md: string) => string;
    maxExtractRows: number;
};

export const MAX_MOCKS = 50;
const MAX_MOCK_ERROR_CHARS = 300;
const MAX_LISTED_PATHS = 30;

const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The real coercion helpers (aiRuntime), loaded on first use. */
export function defaultMockHelpers(): MockHelpers {
    const ai = nodeRequire('../aiRuntime.js') as {
        normalizeSchemaFields: MockHelpers['normalizeSchemaFields']; coerceRowToFields: MockHelpers['coerceRowToFields']; MAX_EXTRACT_ROWS: number;
    };
    return {
        normalizeSchemaFields: ai.normalizeSchemaFields,
        coerceRowToFields: ai.coerceRowToFields,
        markdownToHtml: (md) => (nodeRequire('../../services/email/send.js') as { markdownToHtml: (m: string) => string }).markdownToHtml(md),
        maxExtractRows: ai.MAX_EXTRACT_ROWS,
    };
}

function mockedError(answer: Obj): StepResult {
    const text = typeof answer.$error === 'string' && answer.$error.trim() ? answer.$error : 'Mocked failure';
    return {
        ok: false, error: text.slice(0, MAX_MOCK_ERROR_CHARS),
        ...(typeof answer.$code === 'string' ? { code: answer.$code.slice(0, 60) } : {}),
        ...(typeof answer.$retryable === 'boolean' ? { retryable: answer.$retryable } : {}),
    };
}

const writeNote = (step: Obj): string[] => (step.writeTo !== undefined ? ['mocked: writeTo not applied'] : []);

function mockGenerate(step: Obj, answer: unknown, prompt: string | undefined, h: MockHelpers): StepResult {
    if (typeof prompt === 'string' && !prompt.trim()) return { ok: false, error: 'The prompt is empty' };
    if (step.output === 'structured') {
        const fields = h.normalizeSchemaFields(step.schema);
        if (!fields.length) return { ok: false, error: 'Structured output needs at least one field' };
        if (!isObject(answer)) return { ok: false, error: 'The mock of a structured ai_generate must be an object with the schema fields' };
        return { ok: true, result: h.coerceRowToFields(answer, fields), notes: writeNote(step) };
    }
    const raw = isObject(answer) && typeof answer.text === 'string' ? answer.text : answer;
    if (typeof raw !== 'string') return { ok: false, error: 'The mock of a text ai_generate must be a string or { text }' };
    const text = step.markdownToHtml === true ? h.markdownToHtml(raw) : raw;
    return { ok: true, result: { text, citations: [] }, notes: writeNote(step) };
}

function mockExtract(step: Obj, answer: unknown, h: MockHelpers): StepResult {
    const fields = h.normalizeSchemaFields(step.schema);
    if (!fields.length) return { ok: false, error: 'No output fields are configured for extraction' };
    let list: unknown[];
    if (Array.isArray(answer)) list = answer;
    else if (isObject(answer) && Array.isArray(answer.rows)) list = answer.rows;
    else if (isObject(answer)) list = [answer];
    else return { ok: false, error: 'The mock of an ai_extract must be { rows: [...] }, a list of rows, or one row object' };
    const rows = list.slice(0, h.maxExtractRows).map((r) => h.coerceRowToFields(r, fields));
    const required = fields.filter((f) => f.required).map((f) => f.name);
    const incomplete = required.length
        ? rows.filter((r) => required.some((n) => r[n] === null || r[n] === undefined || r[n] === '')).length
        : 0;
    const summary = step.resultDetail === 'summary';
    return {
        ok: true,
        result: { rows: summary ? [] : rows, count: rows.length, written: 0, incomplete, unmatched: [], unmatchedCount: 0, model: 'mock', tier: 'mock' },
        notes: writeNote(step),
    };
}

/**
 * http_request: the answer of the service, `{ status?, body }` (status 200 when left out). A status
 * outside 200-299 fails the step with `http_status`, as a real answer does; a bare value is the body.
 */
function mockHttp(step: Obj, answer: unknown): StepResult {
    const given = isObject(answer) && (Object.hasOwn(answer, 'status') || Object.hasOwn(answer, 'body')) ? answer : { body: answer };
    const status = given.status === undefined ? 200 : Number(given.status);
    if (!Number.isInteger(status) || status < 100 || status > 599) return { ok: false, error: 'The mock of an http_request needs a status between 100 and 599', retryable: false };
    if (status < 200 || status > 299) return { ok: false, code: 'http_status', error: `The service answered ${status}.`, retryable: false };
    const body = given.body === undefined ? null : given.body;
    if (step.expect === 'text' && body !== null && typeof body !== 'string') return { ok: false, error: 'The mock of an http_request with expect "text" needs a text body', retryable: false };
    return { ok: true, result: { status, body } };
}

/** ai_browse: what the browser found, a text or { answer, visitedUrls? }. */
function mockBrowse(answer: unknown): StepResult {
    const text = typeof answer === 'string' ? answer : (isObject(answer) && typeof answer.answer === 'string' ? answer.answer : null);
    if (text === null) return { ok: false, error: 'The mock of an ai_browse must be a text or { answer, visitedUrls? }', retryable: false };
    const visited = isObject(answer) && Array.isArray(answer.visitedUrls) ? answer.visitedUrls.filter((u) => typeof u === 'string').slice(0, 20) : [];
    return { ok: true, result: { answer: text.slice(0, 16000), truncated: text.length > 16000, visitedUrls: visited } };
}

function mockKb(answer: unknown): StepResult {
    let results: unknown[];
    if (Array.isArray(answer)) results = answer;
    else if (isObject(answer) && Array.isArray(answer.results)) results = answer.results;
    else return { ok: false, error: 'The mock of a kb_query must be a list of results or { results: [...] }' };
    return { ok: true, result: { results, count: results.length } };
}

type MockOpts = { prompt?: string; helpers?: MockHelpers; attempt?: number };
const asIs = (_step: Obj, answer: unknown): StepResult => ({ ok: true, result: answer ?? null });

/** Filing remains a captured write. Only a scoped, read-only message preview can take a fixture. */
export function messagePreview(step: Obj): boolean {
    return step.kind === 'file_intake' && step.messageOnly === true && isObject(step.messageRecordId) && step.writeTo === undefined;
}

function mockMessage(answer: unknown): StepResult {
    return isObject(answer) && isObject(answer.message) && Array.isArray(answer.message.files)
        ? { ok: true, result: answer }
        : { ok: false, error: 'A message preview mock needs a message with a files array.' };
}

/** The answer of each mockable kind, as the step result the real step would give. */
const MOCKERS: Record<string, (step: Obj, answer: unknown, opts: MockOpts) => StepResult> = {
    ai_generate: (step, answer, opts) => mockGenerate(step, answer, opts.prompt, opts.helpers ?? defaultMockHelpers()),
    ai_extract: (step, answer, opts) => mockExtract(step, answer, opts.helpers ?? defaultMockHelpers()),
    kb_query: (_step, answer) => mockKb(answer),
    dataset_query: asIs,
    await_approval: (_step, answer) => mockDecision(answer),
    http_request: (step, answer) => mockHttp(step, answer),
    ai_browse: (_step, answer) => mockBrowse(answer),
    // The stored log and the stored lists change from day to day: the test gives the rows or the hits as they are.
    kb_log_query: asIs,
    sanctions_screen: asIs,
    forecast: asIs,
    predict: asIs,
    detect_anomalies: asIs,
    optimize: asIs,
};

function withMockReceipt(step: Obj, answer: unknown, result: StepResult): StepResult {
    if (!result.ok || step.sourceReport !== true || (step.kind !== 'ai_generate' && step.kind !== 'ai_extract')) return result;
    const simulated = isObject(answer) && isObject(answer.$sourceReport) ? answer.$sourceReport : {};
    const receipt = { ...sourceReport(), selected: 0, read: 0, partiallyRead: 0, skipped: 0, unreadable: 0,
        partial: false, ...simulated, mocked: true, modelCalled: false };
    return { ...result, result: { value: result.result, sourceReport: receipt } };
}

function mockPlan(step: Obj, answer: unknown): StepResult {
    if (step.pdfPageSize !== undefined) return isObject(answer) && Array.isArray(answer.pageBatches)
        ? { ok: true, result: answer }
        : { ok: false, error: 'The mock of a PDF plan needs pageBatches.' };
    return isObject(answer) && Array.isArray(answer.fileBatches) && Array.isArray(answer.rowBatches)
        ? { ok: true, result: answer }
        : { ok: false, error: 'The mock of a batch plan needs fileBatches and rowBatches.' };
}

/**
 * The step result a mocked answer gives. `prompt` is the step's interpolated prompt
 * (ai_generate), so an empty prompt fails the way the real step does.
 */
export function mockStepResult(step: Obj, answer: unknown, opts: MockOpts = {}): StepResult {
    if (isObject(answer) && Array.isArray(answer.$sequence)) {
        const list = answer.$sequence;
        if (!list.length) return { ok: false, error: 'A "$sequence" mock needs at least one answer', retryable: false };
        const at = Math.min(Math.max(1, opts.attempt ?? 1), list.length) - 1;
        return mockStepResult(step, list[at], { ...opts, attempt: 1 });
    }
    if (isObject(answer) && Object.hasOwn(answer, '$error')) return mockedError(answer);
    if (messagePreview(step)) return mockMessage(answer);
    if (step.kind === 'ai_generate' && step.sourceBatches === true) return mockPlan(step, answer);
    const mocker = Object.hasOwn(MOCKERS, String(step.kind)) ? MOCKERS[String(step.kind)] : null;
    if (!mocker) return { ok: false, error: `${String(step.kind)} cannot be mocked` };
    const result = mocker(step, answer, opts);
    return withMockReceipt(step, answer, result);
}

/**
 * How a reader follows call_action into the called actions (sequenceWalk.stepPaths opts).
 * `kinds`: the kinds a mock may name; a saved test passes the kinds whose test answer is `mock`
 * (TEST_MOCK_KINDS), app_run_action the kinds it mocks in a dry run (the default).
 */
export type CallOpts = { resolveCallee?: (id: string) => Obj | null; rootId?: string; kinds?: readonly string[] };

/** The walker paths of `action` a mock may name (AI and read steps), called actions included. */
export function mockablePaths(action: unknown, opts: CallOpts = {}): StepPath[] {
    const kinds = opts.kinds ?? MOCKABLE_KINDS;
    return stepPaths(action, { ...opts, include: (step) => kinds.includes(String(step.kind)) || messagePreview(step) });
}

function listPaths(paths: StepPath[]): string {
    const head = paths.slice(0, MAX_LISTED_PATHS).map((p) => `${p.path} (${p.kind})`).join(', ');
    return paths.length > MAX_LISTED_PATHS ? `${head}, … ${paths.length - MAX_LISTED_PATHS} more` : head || '(none: this action has no AI or read step)';
}

/** A `mock` argument checked against the action: every key a mockable walker path. */
export function checkMock(raw: unknown, action: unknown, opts: CallOpts = {}): { mock: Obj } | { error: string; _fixHint: string } {
    if (raw === undefined || raw === null) return { mock: {} };
    const paths = mockablePaths(action, opts);
    const hint = `Mockable steps of this action: ${listPaths(paths)}.`;
    if (!isObject(raw)) return { error: 'mock must be an object { "<step path>": <answer> }.', _fixHint: hint };
    const keys = Object.keys(raw);
    if (keys.length > MAX_MOCKS) return { error: `mock names ${keys.length} steps; at most ${MAX_MOCKS}.`, _fixHint: hint };
    const size = Buffer.byteLength(JSON.stringify(raw) ?? '', 'utf8');
    const max = scopeBodyLimit(); // a mocked answer stands in for a step result, which a click may carry back
    if (size > max) return { error: `mock is ${formatBytes(size)}; at most ${formatBytes(max)} (STUDIO_APP_RUN_BODY_BYTES).`, _fixHint: hint };
    const known = new Set(paths.map((p) => p.path));
    const bad = keys.filter((k) => !known.has(k));
    if (bad.length) {
        return { error: `mock names ${bad.slice(0, 5).map((k) => `"${k.slice(0, 80)}"`).join(', ')}, not an AI or read step of this action.`, _fixHint: hint };
    }
    return { mock: { ...raw } };
}
