/**
 * app_run_action, the rules without I/O (mcpRunAction.mts runs the steps): which step kinds
 * run in dryRun and which for real, the send_email rule, the rate limit, the caps and the
 * trimming of what goes back to the caller. Read next to the header of mcpRunAction.mts.
 */

import { settingValue } from '../config/serverSettings/current.mts';
import { createRequire } from 'node:module';
import type { Decision } from './sequenceWalk.mts';
import { FLOW_KINDS } from './sequenceWalkFlow.mts';
import { readMockTrigger } from './triggers/mockTriggerScope.mts';
import { formatBytes, scopeBodyLimit } from './runBodyLimit.mts';

export type { Decision };

const nodeRequire = createRequire(import.meta.url);

export type Obj = Record<string, unknown>;
export type Step = Obj & { kind?: string };
export type RunLimits = {
    perMinute: number; budgetMs: number; maxExecuted: number;
    freePerMinute: number; maxReads: number; testsPerCall: number; testsBudgetMs: number; testsPerApp: number;
};


const { STEP_POLICY_LISTS: lists, stepPolicy } = nodeRequire('./componentSpecs/stepRegistry.js') as {
    STEP_POLICY_LISTS: {
        mcpLiveKinds: readonly string[]; mcpDryRunKinds: readonly string[]; mcpMockableKinds: readonly string[]; recordWriteKinds: readonly string[];
        testMockKinds: readonly string[];
    };
    stepPolicy: (kind: unknown, form: string) => string;
};

/** What a saved app test does with a step (componentSpecs/stepMeta.js, the `test` column). */
export type TestAnswer = 'run' | 'mock' | 'capture' | 'skip';
export function testAnswerOf(kind: unknown): TestAnswer {
    return stepPolicy(kind, 'test') as TestAnswer;
}
/** Steps a saved test gives a fixed answer: `test: 'mock'` (without one the test is an error needs_mock). */
export const TEST_MOCK_KINDS: readonly string[] = lists.testMockKinds;
const specs = nodeRequire('./componentSpecs/actionSpecsActionKinds.js') as { DATA_MUTATING_STEP_KINDS: string[] };
const SERVER_KINDS: readonly string[] = specs.DATA_MUTATING_STEP_KINDS;
/** The kinds the walker evaluates itself (the base three and the registry's control kinds): never a host decision. */
export const CONTROL_KINDS: readonly string[] = ['condition', 'switch', 'loop', ...FLOW_KINDS];

// Every list below is derived from the policy rows of the step catalogue (componentSpecs/stepMeta.js,
// or a kind's own registry file); a kind without an answer is in none of them.
/** Steps that run for real when dryRun is false: `mcpRun: 'run'` (what an arriving mail may run, plus delete_record: the owner asked for this run). */
const LIVE_KINDS: readonly string[] = lists.mcpLiveKinds;
/** Steps that run even in dryRun (they read, or call the model): `mcpDryRun: 'mock' | 'run'`; writeTo is stripped there. */
const DRY_RUN_KINDS: readonly string[] = lists.mcpDryRunKinds;
/** Steps a test may give a fixed answer (`mock`): `mcpDryRun: 'mock'`. */
export const MOCKABLE_KINDS: readonly string[] = lists.mcpMockableKinds;
/** Steps that write rows of an app table (`writesRecords`). */
export const RECORD_WRITES: readonly string[] = lists.recordWriteKinds;

export const MAX_LOOP_ITERATIONS = 200;
export const MAX_REPORT_STEPS = 300;
export const MAX_RESULT_CHARS = 3000;
export const MAX_ERROR_CHARS = 300;
const SECRET_KEY_RE = /token|secret|password|passwd|authorization|api[_-]?key|credential|cookie/i;

export const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Report-safe value: depth, size and secret-looking keys bounded. */
export function trimValue(value: unknown, depth = 0): unknown {
    if (value === null || value === undefined || typeof value === 'number' || typeof value === 'boolean') return value ?? null;
    if (typeof value === 'string') return value.length > 300 ? `${value.slice(0, 300)}… (${value.length} chars)` : value;
    if (depth >= 4) return Array.isArray(value) ? `[list of ${value.length}]` : '[object]';
    if (Array.isArray(value)) {
        const head = value.slice(0, 10).map((v) => trimValue(v, depth + 1));
        return value.length > 10 ? [...head, `… ${value.length - 10} more`] : head;
    }
    if (isObject(value)) {
        const out: Obj = {};
        const keys = Object.keys(value);
        for (const k of keys.slice(0, 20)) out[k] = SECRET_KEY_RE.test(k) ? '[redacted]' : trimValue(value[k], depth + 1);
        if (keys.length > 20) out['…'] = `${keys.length - 20} more keys`;
        return out;
    }
    return String(value).slice(0, 100);
}

export function trimResult(value: unknown): unknown {
    const trimmed = trimValue(value);
    const text = JSON.stringify(trimmed) ?? '';
    return text.length > MAX_RESULT_CHARS ? `${text.slice(0, MAX_RESULT_CHARS)}… (trimmed)` : trimmed;
}

export function short(v: unknown, max = 200): string | null {
    if (v === null || v === undefined) return null;
    const s = typeof v === 'string' ? v : JSON.stringify(v);
    return s.length > max ? `${s.slice(0, max)}…` : s;
}

/**
 * What to do with one step. Pure. This is the whole policy:
 * the send_email guarantee lives here AND is re-checked by runGuarded right before execution.
 */
export function decideStep(step: Step, dryRun: boolean, inLoop: boolean, wouldSend?: Obj, wouldWrite?: Obj): Decision {
    const kind = String(step.kind);
    if (kind === 'wait') return { run: false, status: 'skipped', reason: 'wait: a test run does not wait; a real run waits here (on the server it may go on hold and continue later)', code: 'skip_wait' };
    if (!SERVER_KINDS.includes(kind)) return { run: false, status: 'skipped', reason: 'client step (runs in the browser; skipped here)', code: 'skip_client_step' };
    if (kind === 'send_email') {
        if (dryRun) return { run: false, status: 'skipped', reason: 'dryRun: send_email is never executed', code: 'skip_dry_run', result: { wouldSend: wouldSend ?? {} } };
        if (inLoop) return { run: false, status: 'refused', reason: 'send_email inside a loop is never run by app_run_action' };
        if (step.mode !== 'draft') return { run: false, status: 'refused', reason: 'send_email runs here only with mode "draft" (a draft in the mailbox); this step would send' };
        return { run: true, step: { ...step, mode: 'draft' } };
    }
    if (dryRun) {
        if (DRY_RUN_KINDS.includes(kind)) {
            if (step.writeTo === undefined) return { run: true, step };
            const { writeTo: _dropped, ...rest } = step;
            return { run: true, step: rest, note: 'dryRun: writeTo not applied, no rows written' };
        }
        if (kind === 'transaction') {
            const children = Array.isArray(step.steps) ? step.steps : [];
            const would = children.slice(0, 50).map((c) => ({ kind: isObject(c) ? short(c.kind, 40) : null, tableId: isObject(c) ? short(c.tableId) : null }));
            return { run: false, status: 'skipped', reason: `dryRun: would write ${children.length} record step(s) in one transaction; nothing is executed`, code: 'skip_dry_run', result: { wouldWrite: would } };
        }
        const verb = RECORD_WRITES.includes(kind) ? 'would write' : 'would run';
        return { run: false, status: 'skipped', reason: `dryRun: ${verb} (${kind}); nothing is executed`, code: 'skip_dry_run', result: RECORD_WRITES.includes(kind) ? { wouldWrite: { kind, tableId: short(step.tableId), ...(wouldWrite ?? {}) } } : undefined };
    }
    if (!LIVE_KINDS.includes(kind)) {
        return { run: false, status: 'refused', reason: `${kind} is not run by app_run_action (it reaches people or needs a viewer session); test it with a button click` };
    }
    return { run: true, step };
}

// ── Rate limit ──────────────────────────────────────────────────────────────

const RATE_WINDOW_MS = 60_000;
const windows = new Map<string, number[]>();
const freeWindows = new Map<string, number[]>();

/** When the next slot in the refused rolling window can open. A custom limiter may keep its own clock. */
export function retryAfterSecs(userId: string, now: number, free = false): number {
    const first = (free ? freeWindows : windows).get(userId)?.[0] ?? now;
    return Math.max(1, Math.ceil((first + RATE_WINDOW_MS - now) / 1000));
}

function takeFrom(store: Map<string, number[]>, userId: string, now: number, perMinute: number): boolean {
    if (perMinute === 0) return true;
    const recent = (store.get(userId) || []).filter((t) => now - t < RATE_WINDOW_MS);
    if (recent.length >= perMinute) { store.set(userId, recent); return false; }
    recent.push(now);
    store.set(userId, recent);
    return true;
}

/**
 * One PAID run for this user, or false when the per-minute budget is spent (perMinute 0 =
 * unlimited). A live run takes it up front; a dry run only when a step first reaches the
 * executor (an AI step that is not mocked), so a fully mocked test is free.
 */
export function takeRunBudget(userId: string, now: number, perMinute: number): boolean {
    return takeFrom(windows, userId, now, perMinute);
}

/**
 * The hygiene window every app_run_action / app_run_tests call takes once, mocked or not:
 * a free run still reads the database (STUDIO_MCP_RUN_ACTION_FREE_PER_MINUTE, 0 = unlimited).
 */
export function takeFreeBudget(userId: string, now: number, perMinute: number): boolean {
    return takeFrom(freeWindows, userId, now, perMinute);
}

/** Test seam. */
export function resetRunWindows(): void { windows.clear(); freeWindows.clear(); }

function intFromEnv(name: string, fallback: number): number {
    const raw = settingValue(name);
    if (raw === undefined || raw === '') return fallback;
    const n = Number(raw);
    return Number.isInteger(n) && n >= 0 ? n : fallback;
}

/** The env variable behind each runtime cap, for messages that name it. */
export const LIMIT_ENV: Readonly<Record<keyof RunLimits, string>> = Object.freeze({
    perMinute: 'STUDIO_MCP_RUN_ACTION_PER_MINUTE',
    budgetMs: 'STUDIO_MCP_RUN_ACTION_BUDGET_MS',
    maxExecuted: 'STUDIO_MCP_RUN_ACTION_MAX_STEPS',
    freePerMinute: 'STUDIO_MCP_RUN_ACTION_FREE_PER_MINUTE',
    maxReads: 'STUDIO_MCP_RUN_ACTION_MAX_READS',
    testsPerCall: 'STUDIO_MCP_RUN_TESTS_MAX',
    testsBudgetMs: 'STUDIO_APP_GOLIVE_FAST_BUDGET_MS',
    testsPerApp: 'STUDIO_APP_TESTS_MAX',
});

/**
 * Older names a cap is still read from when its own variable is not set. The budget of a run
 * of tests was STUDIO_MCP_RUN_TESTS_BUDGET_MS before it became the budget of the fast round.
 */
export const LIMIT_ALIASES: Readonly<Partial<Record<keyof RunLimits, string>>> = Object.freeze({
    testsBudgetMs: 'STUDIO_MCP_RUN_TESTS_BUDGET_MS',
});

const isSet = (name: string): boolean => settingValue(name) !== undefined && settingValue(name) !== '';

/** The variable a cap is read from right now: its own, or its alias when only that one is set. */
export function limitEnvName(key: keyof RunLimits): string {
    const alias = LIMIT_ALIASES[key];
    return alias && !isSet(LIMIT_ENV[key]) && isSet(alias) ? alias : LIMIT_ENV[key];
}

const LIMIT_DEFAULTS: Readonly<RunLimits> = Object.freeze({
    perMinute: 10, budgetMs: 120_000, maxExecuted: 500,
    freePerMinute: 120, maxReads: 500, testsPerCall: 100, testsBudgetMs: 60_000, testsPerApp: 500,
});

/**
 * Caps, read on every call (0 = unlimited): STUDIO_MCP_RUN_ACTION_PER_MINUTE 10, _BUDGET_MS 120000,
 * _MAX_STEPS 500, _FREE_PER_MINUTE 120, _MAX_READS 500; STUDIO_MCP_RUN_TESTS_MAX 100,
 * STUDIO_APP_GOLIVE_FAST_BUDGET_MS 60000 (alias STUDIO_MCP_RUN_TESTS_BUDGET_MS); STUDIO_APP_TESTS_MAX 500.
 */
export function runLimits(): RunLimits {
    const out = { ...LIMIT_DEFAULTS };
    for (const key of Object.keys(LIMIT_ENV) as Array<keyof RunLimits>) out[key] = intFromEnv(limitEnvName(key), LIMIT_DEFAULTS[key]);
    return out;
}

/** "limit 10 (STUDIO_MCP_RUN_ACTION_PER_MINUTE=10)": the words every limit message uses. */
export function limitText(limits: RunLimits, key: keyof RunLimits): string {
    return `${limitEnvName(key)}=${limits[key]}`;
}

// ── Scope ───────────────────────────────────────────────────────────────────

/**
 * `params` tests a called action on its own (what call_action would pass as params.<name>);
 * `trigger` a mocked trigger root for an action a trigger starts (triggers/mockTriggerScope.mts);
 * `value` the value a click hands its action (the column a card is dropped on, a field's new value).
 */
export type RunScope = { vars: Obj; form: Obj; item: unknown; params?: Obj; trigger?: Obj; value?: unknown };

/** The keys a scope holds; any other key is refused by name, never dropped. */
export const SCOPE_KEYS: readonly string[] = Object.freeze(['vars', 'form', 'item', 'params', 'trigger', 'value']);

/** A refusal a person reads: English, plus the key and values the editor shows in their language. */
export type ScopeProblem = { error: string; key?: string; values?: Record<string, string | number> };

/**
 * What a click would have in scope: { vars?, form?, item?, params?, trigger?, value? }, at most what a click
 * may send (runBodyLimit.mts). A key it does not know is refused with its name: a dropped key would
 * leave a run (or a saved test) checking less than it seems.
 */
export function readScope(raw: unknown): RunScope | ScopeProblem {
    if (raw === undefined || raw === null) return { vars: {}, form: {}, item: undefined };
    if (!isObject(raw)) return { error: 'scope must be an object { vars?, form?, item?, params? }.' };
    const unknownKeys = Object.keys(raw).filter((k) => !SCOPE_KEYS.includes(k));
    if (unknownKeys.length) {
        const names = unknownKeys.slice(0, 5).join(', ');
        return {
            error: `scope.${unknownKeys[0]} is not something a run can start with: a scope holds only ${SCOPE_KEYS.join(', ')} (found ${names}).`,
            key: 'studio_tests.err_scope_key', values: { key: unknownKeys[0], known: SCOPE_KEYS.join(', ') },
        };
    }
    const bag = (v: unknown, name: string): Obj | string => {
        if (v === undefined || v === null) return {};
        if (!isObject(v)) return `scope.${name} must be an object.`;
        return v;
    };
    const vars = bag(raw.vars, 'vars');
    const form = bag(raw.form, 'form');
    const params = bag(raw.params, 'params');
    if (typeof vars === 'string') return { error: vars };
    if (typeof form === 'string') return { error: form };
    if (typeof params === 'string') return { error: params };
    const trigger = readMockTrigger(raw.trigger);
    if (trigger && 'error' in trigger) return { error: trigger.error as string };
    const size = Buffer.byteLength(JSON.stringify(raw), 'utf8');
    const max = scopeBodyLimit();
    if (size > max) return { error: `scope is ${formatBytes(size)}; a click can send at most ${formatBytes(max)} (STUDIO_APP_RUN_BODY_BYTES).` };
    // params, trigger and value only when given: a saved test without them keeps its stored shape.
    return {
        vars: { ...vars }, form: { ...form }, item: raw.item,
        ...(raw.params !== undefined && raw.params !== null ? { params: { ...params } } : {}),
        ...(trigger ? { trigger } : {}),
        ...(raw.value !== undefined ? { value: raw.value } : {}),
    };
}

