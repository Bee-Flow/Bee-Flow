/**
 * Build a short-lived dry-run fixture from a readable journey. Nothing here
 * selects a run or widens access. Only the server constructs recording keys.
 */
import { createRequire } from 'node:module';
import { canonicalHash, recordingKey, type RecordedReads } from '../../core/automationRunner/recordedReads.mts';

const nodeRequire = createRequire(import.meta.url);
const { isTruncatedOutput } = nodeRequire('../../stores/automationStore/payloadTruncation') as {
    isTruncatedOutput: (output: unknown) => boolean;
};

type Node = Record<string, unknown> & { id: string };
export type PreviewStep = {
    runId?: string;
    stepId?: string;
    parentStepId?: string | null;
    attempts?: number;
    stepType?: string;
    status?: string;
    input?: unknown;
    output?: unknown;
};

const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const node = (v: unknown): v is Node => object(v) && typeof v.id === 'string' && v.id.length > 0;
const sequence = (v: unknown): Node[] => Array.isArray(v) ? v.filter(node) : [];

function triggerFor(definition: unknown, id?: string | null): Node | null {
    if (!object(definition)) return null;
    const primary = node(definition.trigger) ? definition.trigger : null;
    if (!id || id === primary?.id) return primary;
    return sequence(definition.triggers).find(t => t.id === id) ?? null;
}

/** Never silently feed a deleted secondary trigger's data to the primary one. */
export function matchingTrigger(then: unknown, now: unknown, rootStepId?: string | null): string | null {
    const source = triggerFor(then, rootStepId);
    if (!source) return null;
    const target = triggerFor(now, source.id);
    if (!target || target.kind !== source.kind) return null;
    if (source.kind === 'app_event' && canonicalHash(source.appEvent) !== canonicalHash(target.appEvent)) return null;
    return target.id;
}

function stepsOf(definition: unknown): Map<string, Node> {
    const steps = object(definition) ? sequence(definition.steps) : [];
    return new Map(steps.map(step => [step.id, step]));
}

/** Layout and display names never change which action produced a receipt. */
function fingerprint(step: Node) {
    const comparable = { ...step };
    for (const key of ['label', 'position', 'x', 'y']) delete comparable[key];
    return canonicalHash(comparable);
}

// The store returns journey legs oldest first. Attempts start again on
// another leg. Keep its last attempt even when it did not succeed.
export function latestRootSteps(steps: PreviewStep[]) {
    const latest = new Map<string, PreviewStep>();
    for (const row of steps) {
        if (!row.stepId || row.parentStepId) continue;
        const prior = latest.get(row.stepId);
        if (prior && prior.runId === row.runId && (prior.attempts ?? 1) > (row.attempts ?? 1)) continue;
        latest.set(row.stepId, row);
    }
    return [...latest.values()];
}

function usable(row: PreviewStep) {
    if (row.status !== 'success' || row.output == null || isTruncatedOutput(row.output) || isTruncatedOutput(row.input)) return false;
    // Two different credentials can have identical persisted masks. A masked
    // input therefore cannot prove that the request still matches.
    if (JSON.stringify(row.input)?.includes('«redacted:')) return false;
    const output = row.output;
    return !object(output) || !(output._dryRun || output._dryRunRecorded || output._dryRunSynthesised || output._noRecording);
}

function sameAction(old: Node | undefined, next: Node | undefined, row: PreviewStep): old is Node {
    return !!old && !!next && !old.forEach && old.type === row.stepType && fingerprint(old) === fingerprint(next);
}

const REMOTE = new Set(['ai_step', 'http_request', 'datatable', 'kb_query_log', 'data_extraction']);

/**
 * A later attempt supersedes an earlier success, even when it failed.
 * Local transforms and branches always execute again against the new draft.
 * Do not turn a loop's aggregate into the answer for every iteration.
 */
export function previewValues(then: unknown, now: unknown, steps: PreviewStep[], originalTrigger?: unknown): RecordedReads {
    const previous = stepsOf(then);
    const current = stepsOf(now);
    const byKey: Record<string, unknown> = Object.create(null);
    const unchanged: Record<string, unknown> = Object.create(null);
    const outputHashes: Record<string, string> = Object.create(null);
    for (const row of latestRootSteps(steps)) {
        const id = row.stepId;
        if (!id || !usable(row)) continue;
        outputHashes[id] = canonicalHash(row.output ?? null);
        // Remote step contracts are objects. A legacy scalar/array cannot
        // carry the provenance marker on its recorded row.
        if (!object(row.output)) continue;
        const old = previous.get(id);
        const next = current.get(id);
        if (!sameAction(old, next, row)) continue;
        if (row.stepType === 'integration_action' && typeof old.tool === 'string') {
            byKey[recordingKey(id, old.tool, row.input)] = row.output;
        } else if (row.stepType && REMOTE.has(row.stepType)) {
            unchanged[id] = row.output;
        }
    }
    return {
        recordedOnly: true, previewValues: true, byKey, unchanged, outputHashes, skipUpstream: [],
        triggerHash: canonicalHash(originalTrigger ?? {}),
    };
}
