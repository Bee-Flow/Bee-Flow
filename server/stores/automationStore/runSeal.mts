/**
 * What an automation run keeps of its steps (automation_run_steps.input_json / output_json, the full copy of a large
 * output in automation_run_full_outputs) is sealed under the key of the run's owner: the automation's project when
 * it has one, else the person who owns it (security/scopeSeal.mts, the same choice as security/automationsGate.mts
 * ownerAutomationsOff). The run history holds what a step read and wrote, which is the customer's data.
 *
 *   column value   a JSON string holding the envelope: "e2.<kid>.<iv>.<ct>"
 *   bound to       [runId, stepId, attempts, 'input' | 'output' | 'full_output']
 *
 * Rows from before stay readable as they are (both forms) until the conversion
 * (migrations/always-encrypted-2026-12.js) reaches them. A run writes only after the automations gate said yes, so the
 * key is there; if it is not, the write refuses rather than store the payload in clear.
 */

import { createRequire } from 'node:module';
import { isSealed, openBytesForScope, openForScope, sealBytesForScope, sealForScope, type ScopeTarget } from '../../security/scopeSeal.mts';

const nodeRequire = createRequire(import.meta.url);

type Row = Record<string, unknown>;
type GetOne = (sql: string, params?: unknown[]) => Promise<Row | null>;

export const PURPOSE = 'automation.run_step';
const CACHE_MAX = 500;
const scopes = new Map<string, ScopeTarget>();

const defaultGetOne = (): GetOne => (nodeRequire('../../db.js') as { getOne: GetOne }).getOne;

/** The scope an automation's data is sealed under: its project when it has one, else the person who owns it. */
export function scopeOfAutomation(a: { userId: string; projectId?: string | null; organizationId?: string | null }): ScopeTarget {
    return a.projectId
        ? { type: 'p', id: String(a.projectId) }
        : { type: 'ud', id: String(a.userId), orgId: a.organizationId ?? null };
}

/** The scope a run's records are sealed under. Throws for a run that does not exist. */
export async function scopeOfRun(runId: string, getOne: GetOne = defaultGetOne()): Promise<ScopeTarget> {
    const hit = scopes.get(runId);
    if (hit) return hit;
    const row = await getOne(
        `SELECT a.user_id, a.project_id, a.organization_id FROM automation_runs r JOIN automations a ON a.id = r.automation_id WHERE r.id = $1`,
        [runId],
    );
    if (!row) throw new Error(`automation run ${runId} not found`);
    const scope = scopeOfAutomation({ userId: String(row.user_id), projectId: row.project_id as string | null, organizationId: row.organization_id as string | null });
    if (scopes.size >= CACHE_MAX) scopes.delete(scopes.keys().next().value as string);
    scopes.set(runId, scope);
    return scope;
}

export interface StepRef { runId: string; stepId: string; attempts: number }
type Field = 'input' | 'output';

const bindings = (ref: StepRef, field: string): string[] => [ref.runId, ref.stepId, String(ref.attempts || 1), field];

/** The column value for a JSON text (`JSON.stringify` of the payload): the envelope, as a JSON string. Null stays null. */
export async function sealStepJson(ref: StepRef, field: Field, json: string | null, getOne?: GetOne): Promise<string | null> {
    if (json === null || json === undefined) return null;
    const sealed = await sealForScope(await scopeOfRun(ref.runId, getOne), { purpose: PURPOSE, bindings: bindings(ref, field), plaintext: json });
    return JSON.stringify(sealed);
}

/** A parsed column value (node-postgres parses json): a sealed one opened and parsed again, anything else as it is. */
export async function openStepValue(ref: StepRef, field: Field, value: unknown): Promise<unknown> {
    if (!isSealed(value)) return value;
    const text = await openForScope(value as string, { purpose: PURPOSE, bindings: bindings(ref, field) });
    return JSON.parse(String(text));
}

/** Open input_json / output_json of step rows in place of their sealed form (rows keep their shape). */
export async function openStepRows<R extends Row>(rows: R[]): Promise<R[]> {
    const out: R[] = [];
    for (const row of rows) {
        const ref: StepRef = { runId: String(row.run_id), stepId: String(row.step_id), attempts: Number(row.attempts) || 1 };
        const next = { ...row };
        if ('input_json' in row) (next as Row).input_json = await openStepValue(ref, 'input', row.input_json);
        if ('output_json' in row) (next as Row).output_json = await openStepValue(ref, 'output', row.output_json);
        out.push(next);
    }
    return out;
}

/** The gzipped full output of a step, sealed (bytes form). */
export async function sealFullOutput(ref: StepRef, packed: Buffer, getOne?: GetOne): Promise<Buffer> {
    return sealBytesForScope(await scopeOfRun(ref.runId, getOne), { purpose: PURPOSE, bindings: bindings(ref, 'full_output'), plaintext: packed });
}

/** The gzipped full output, opened when sealed. */
export function openFullOutput(ref: StepRef, stored: Buffer | Uint8Array): Promise<Buffer> {
    return openBytesForScope(Buffer.isBuffer(stored) ? stored : Buffer.from(stored), { purpose: PURPOSE, bindings: bindings(ref, 'full_output') });
}

export const FIXTURE_PURPOSE = 'automation.test_fixture';
const fixtureBindings = (fixtureId: string, runId: string, stepId: string): string[] => [fixtureId, runId, stepId, 'fixture'];

/** The column value of a test fixture's captured input (`JSON.stringify` of it): the envelope, as a JSON string. */
export async function sealFixtureJson(fixtureId: string, runId: string, stepId: string, json: string, getOne?: GetOne): Promise<string> {
    const sealed = await sealForScope(await scopeOfRun(runId, getOne), { purpose: FIXTURE_PURPOSE, bindings: fixtureBindings(fixtureId, runId, stepId), plaintext: json });
    return JSON.stringify(sealed);
}

/** A parsed fixture column: a sealed one opened and parsed again, anything else as it is. */
export async function openFixtureValue(fixtureId: string, runId: string, stepId: string, value: unknown): Promise<unknown> {
    if (!isSealed(value)) return value;
    const text = await openForScope(value as string, { purpose: FIXTURE_PURPOSE, bindings: fixtureBindings(fixtureId, runId, stepId) });
    return JSON.parse(String(text));
}

type SealedUploader = { uploadSealedFile(key: string, buffer: Buffer, contentType: string, scope: ScopeTarget): Promise<unknown> };

/** A file a run produced (automation_generated_files), stored sealed under the run's scope (stores/storage/sealedObjects.mts). */
export async function uploadRunFile(
    runId: string, { key, buffer, contentType }: { key: string; buffer: Buffer; contentType: string },
    storage: SealedUploader = nodeRequire('../storageStore') as SealedUploader, getOne?: GetOne,
): Promise<void> {
    await storage.uploadSealedFile(key, buffer, contentType, await scopeOfRun(runId, getOne));
}

export function __forgetRunScopesForTests(): void {
    scopes.clear();
}
