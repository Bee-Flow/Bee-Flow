/**
 * The checks a team run makes on the whole app once its agents have landed, and whose part each
 * finding is in. They are the checks the builder already has, run through the builder's own
 * tools on the app as it is stored:
 *
 *   validation   the definition against the data model (appStudio/validate.js)
 *   dry_run      every data binding and data step read against the real tables (app_dry_run)
 *   code_build   the build of the app's code, as its last write left it (app_code_list)
 *   tests        the saved tests (app_run_tests); the owner's, so a builder's run skips them
 *   planned_screens   every screen of the plan exists and holds a component (./assignment.mts);
 *                only in a run with a plan
 *
 * A finding carries the claim it is in (./ownership.mts), so the run hands it back to the agent
 * that owns that part. A check that cannot run says so (`skipped` with the reason); it never
 * counts as passed.
 */

import { createRequire } from 'node:module';
import { ACTION_PREFIX, APP_PART, SCREEN_PREFIX } from '../../../../appStudio/definitionParts.mts';
import { CODE_APP_KEYS, CODE_CLAIM, TESTS_CLAIM } from './ownership.mts';
import type { Claim } from './ownership.mts';
import type { AgentDraft, ApplyCall } from './agentGate.mts';
import { hiddenTables } from './actorView.mts';
import { planGaps } from './assignment.mts';
import type { TeamPlan } from './teamPlan.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
export type CheckId = 'validation' | 'planned_screens' | 'dry_run' | 'code_build' | 'tests';
export type CheckStatus = 'ok' | 'failed' | 'skipped';

export interface Finding {
    check: CheckId;
    /** The part the finding is in. */
    claim: Claim;
    text: string;
    unavailable?: boolean;
    /** For the owner's private repair note only. Never copy observed values. */
    expect?: { op: string; value: boolean | number };
}

export interface CheckResult {
    id: CheckId;
    status: CheckStatus;
    /** How many findings; for tests the number that failed. */
    count: number;
    /** Why a check was skipped: 'owner' (the owner's check), 'none' (nothing to check), 'error' (it could not run). */
    reason?: 'owner' | 'none' | 'error';
}

export interface ChecksOutcome {
    checks: CheckResult[];
    findings: Finding[];
}

export interface ChecksInput {
    /** The app as it is stored now, in a draft of the person who started the run. */
    draft: AgentDraft;
    builderRun: boolean;
    apply: ApplyCall;
    /** The plan of the run: its screens are checked. Absent or null: a run without a plan. */
    plan?: TeamPlan | null;
}

const MAX_FINDINGS = 40;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : []);
const oneLine = (v: unknown, max: number): string => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** The claim of a finding by its path in the definition: `screens[2]…` is that screen, `actions.<id>…` that action, the code keys the code, anything else the app. */
export function claimOfPath(def: unknown, path: unknown): Claim {
    const p = typeof path === 'string' ? path : '';
    if (p.startsWith('screens[')) {
        const index = Number(p.slice('screens['.length, p.indexOf(']')));
        const screen = isObj(def) ? list(def.screens)[index] : undefined;
        if (screen && typeof screen.id === 'string') return SCREEN_PREFIX + screen.id;
    }
    if (p.startsWith('actions.')) {
        const rest = p.slice('actions.'.length);
        const end = [rest.indexOf('.'), rest.indexOf('[')].filter((i) => i >= 0).sort((a, b) => a - b)[0];
        const id = end === undefined ? rest : rest.slice(0, end);
        if (id) return ACTION_PREFIX + id;
    }
    // The declared code components and the build pin are written by the code tools.
    if (CODE_APP_KEYS.some((key) => p === key || p.startsWith(`${key}.`) || p.startsWith(`${key}[`))) return CODE_CLAIM;
    return APP_PART;
}

/** The claim of a component by its id: the screen it is on. */
export function claimOfNode(def: unknown, nodeId: unknown): Claim {
    if (typeof nodeId !== 'string' || !nodeId) return APP_PART;
    const holds = (nodes: unknown): boolean => list(nodes).some((n) => n.id === nodeId || holds(n.children));
    for (const screen of isObj(def) ? list(def.screens) : []) {
        if (screen.id === nodeId || list(screen.sections).some((s) => s.id === nodeId || holds(s.children))) return SCREEN_PREFIX + String(screen.id);
    }
    return APP_PART;
}

/** The validation of a draft as findings, each with the part it is in. */
export function validation(draft: AgentDraft): { result: CheckResult; findings: Finding[] } {
    const { validateAppDefinition } = nodeRequire('../../../../appStudio/validate') as { validateAppDefinition: (def: unknown, opts: Obj) => { errors?: unknown[] } };
    const out = validateAppDefinition(draft.def, { dataModel: draft.dataModel, datasets: draft.datasetIds, datatables: draft._ownerDatatables, layoutHygiene: true });
    const findings = list(out.errors).map((e): Finding => ({
        check: 'validation', claim: claimOfPath(draft.def, e.path),
        text: oneLine(`${String(e.message ?? '')} (${String(e.path ?? '')})${e.hint ? ` — ${String(e.hint)}` : ''}`, 500),
    }));
    return { result: { id: 'validation', status: findings.length ? 'failed' : 'ok', count: findings.length }, findings };
}

/**
 * The data check of the whole app. A builder's run reads as the builder: the check counts rows
 * under the owner's name, so it is the owner's while the app links a table the builder may not
 * open (./actorView.mts).
 */
async function dryRun(input: ChecksInput): Promise<{ result: CheckResult; findings: Finding[] }> {
    if (hiddenTables(input.draft).length) return { result: { id: 'dry_run', status: 'skipped', count: 0, reason: 'owner' }, findings: [] };
    return dryRunFindings(input);
}

async function dryRunFindings(input: ChecksInput): Promise<{ result: CheckResult; findings: Finding[] }> {
    const out = await input.apply('app_dry_run', {}, input.draft);
    if (!isObj(out) || typeof out.error === 'string') return { result: { id: 'dry_run', status: 'skipped', count: 0, reason: 'error' }, findings: [] };
    const findings: Finding[] = [];
    for (const b of list(out.bindings).filter((x) => x.ok === false)) {
        findings.push({ check: 'dry_run', claim: claimOfNode(input.draft.def, b.nodeId), text: oneLine(`The ${String(b.kind ?? 'data')} binding of ${String(b.nodeId ?? 'a component')}.${String(b.prop ?? '')} failed: ${String(b.error ?? b.reason ?? 'it could not be read')}`, 500) });
    }
    for (const a of list(out.actions).filter((x) => x.ok === false)) {
        const errors = Array.isArray(a.errors) ? a.errors.map((e) => String(e)).join('; ') : 'a data step does not fit the data model';
        findings.push({ check: 'dry_run', claim: ACTION_PREFIX + String(a.actionId ?? ''), text: oneLine(`The ${String(a.step ?? 'data')} step of action ${String(a.actionId ?? '')}: ${errors}`, 500) });
    }
    return { result: { id: 'dry_run', status: findings.length ? 'failed' : 'ok', count: findings.length }, findings };
}

const hasCode = (def: Obj): boolean => isObj(def.codeComponents) && Object.keys(def.codeComponents).length > 0;

async function codeBuild(input: ChecksInput): Promise<{ result: CheckResult; findings: Finding[] }> {
    if (!hasCode(input.draft.def)) return { result: { id: 'code_build', status: 'skipped', count: 0, reason: 'none' }, findings: [] };
    const out = await input.apply('app_code_list', {}, input.draft);
    const build = isObj(out) && isObj(out.build) ? out.build : null;
    if (!build) return { result: { id: 'code_build', status: 'skipped', count: 0, reason: isObj(out) && out.error ? 'error' : 'none' }, findings: [] };
    if (build.status === 'ok') return { result: { id: 'code_build', status: 'ok', count: 0 }, findings: [] };
    const findings = list(build.diagnostics).slice(0, 10).map((d): Finding => ({
        check: 'code_build', claim: CODE_CLAIM, text: oneLine(`${String(d.file ?? '')}:${String(d.line ?? '')} ${String(d.message ?? d.code ?? 'the build failed')}`, 400),
    }));
    if (!findings.length) findings.push({ check: 'code_build', claim: CODE_CLAIM, text: 'The build of the app\'s code failed.' });
    return { result: { id: 'code_build', status: 'failed', count: findings.length }, findings };
}

/** The runner's diagnostic carries a testId. The target lives on the test,
 * not the diagnostic. Route by id, never by a non-unique display name. */
function testClaim(failure: Obj, targets: Map<string, Obj>): Claim {
    if (failure.code === 'needs_mock' || failure.code === 'stale') return TESTS_CLAIM;
    const target = typeof failure.testId === 'string' ? targets.get(failure.testId) : undefined;
    const action = target?.actionId ?? failure.actionId;
    if (typeof action === 'string' && action) return ACTION_PREFIX + action;
    if (typeof target?.screenId === 'string' && target.screenId) return SCREEN_PREFIX + target.screenId;
    if (typeof target?.component === 'string' && target.component) return CODE_CLAIM;
    return TESTS_CLAIM;
}

function actionExpectation(f: Obj) {
    if (f.kind !== 'action' || typeof f.op !== 'string' || !['is', 'gt', 'gte', 'lt', 'lte'].includes(f.op)) return;
    const value = f.expected;
    if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) return { op: f.op, value };
}

async function tests(input: ChecksInput): Promise<{ result: CheckResult; findings: Finding[] }> {
    if (input.builderRun) return { result: { id: 'tests', status: 'skipped', count: 0, reason: 'owner' }, findings: [] };
    const listed = await input.apply('app_list_tests', { compact: true }, input.draft);
    const saved = isObj(listed) ? list(listed.tests) : [];
    if (!saved.length) return { result: { id: 'tests', status: 'skipped', count: 0, reason: isObj(listed) && listed.error ? 'error' : 'none' }, findings: [] };
    const out = await input.apply('app_run_tests', {}, input.draft);
    if (!isObj(out) || typeof out.error === 'string' || typeof out.verdict !== 'string') return { result: { id: 'tests', status: 'skipped', count: 0, reason: 'error' }, findings: [] };
    const failed = list(out.failures);
    const targets = new Map<string, Obj>();
    for (const test of [...saved, ...list(out.tests)]) {
        if (typeof test.id === 'string' && test.id && isObj(test.target)) targets.set(test.id, test.target);
    }
    // A failure names its test and the path that failed, never the value the run read (stored app text).
    const findings = failed.slice(0, 10).map((f): Finding => ({
        check: 'tests', claim: testClaim(f, targets), expect: actionExpectation(f),
        ...(f.status === 'infra' ? { unavailable: true } : {}),
        text: oneLine(`The test "${String(f.test ?? '')}" failed${f.path ? ` at ${String(f.path)}` : ''}${f.code ? ` (${String(f.code)})` : ''}`, 300),
    }));
    // A round in which no test ran proves nothing: skipped, never passed.
    if (out.verdict === 'not_run') return { result: { id: 'tests', status: 'skipped', count: 0, reason: 'none' }, findings: [] };
    return { result: { id: 'tests', status: out.ok === true ? 'ok' : 'failed', count: failed.length }, findings };
}

/** Every screen of the plan exists and holds a component; null in a run without planned screens. */
export function plannedScreens(plan: TeamPlan | null | undefined, def: unknown): { result: CheckResult; findings: Finding[] } | null {
    if (!plan?.agents.some((a) => a.kind === 'build' && a.screens.length)) return null;
    const findings = planGaps(plan, def, new Set()).screens.map((g): Finding => ({
        check: 'planned_screens', claim: g.screenId ? SCREEN_PREFIX + g.screenId : APP_PART,
        text: g.gap === 'missing' ? `The planned screen "${g.name}" does not exist.` : `The planned screen "${g.name}" has no components.`,
    }));
    return { result: { id: 'planned_screens', status: findings.length ? 'failed' : 'ok', count: findings.length }, findings };
}

/** Run every check on the stored app. A check that throws is reported as skipped, never as passed. */
export async function runChecks(input: ChecksInput): Promise<ChecksOutcome> {
    const safe = async (id: CheckId, fn: () => Promise<{ result: CheckResult; findings: Finding[] }> | { result: CheckResult; findings: Finding[] }) => {
        try { return await fn(); } catch { return { result: { id, status: 'skipped' as const, count: 0, reason: 'error' as const }, findings: [] }; }
    };
    const planned = plannedScreens(input.plan, input.draft.def);
    const parts = [
        await safe('validation', () => validation(input.draft)),
        ...(planned ? [planned] : []),
        await safe('dry_run', () => dryRun(input)),
        await safe('code_build', () => codeBuild(input)),
        await safe('tests', () => tests(input)),
    ];
    return { checks: parts.map((p) => p.result), findings: parts.flatMap((p) => p.findings).slice(0, MAX_FINDINGS) };
}

/** The same findings as last round, in any order: another round would change nothing. */
export function sameFindings(a: readonly Finding[], b: readonly Finding[]): boolean {
    const key = (f: readonly Finding[]): string => f.map((x) => `${x.check}|${x.claim}|${x.text}`).sort().join('\n');
    return key(a) === key(b);
}
