/**
 * The AI builder's review state (routes/ai/automationBuilder: workMode.js,
 * turnClosing.js, sessionSnapshot.js): the plan under review, the model's
 * questions, a staged proposal — as the stream's `review_plan`,
 * `review_questions` and `proposal_preview` frames and the persisted session
 * carry them — and POST /builder/session/:id/review, which records what the
 * person did with one (Apply, Discard, reject the plan).
 *
 * The plan and the questions are read into the shapes of @/shared/builder;
 * the proposal stays a pair of flow definitions (components/ai/proposalModel
 * turns it into rows).
 */

import { api } from '@/core/api/client';
import { field, nullable, pick, shapeListOf, shapeOf } from '@/core/api/contract';
import type { BuilderPlan, BuilderQuestion, PlanStatus, PlanTable } from '@/shared/builder';

import { normalizeDefinitionShape } from '../model/normalize';
import type { FlowDefinition } from '../model/types';

/** A table the proposal stages: created by the server on Apply. */
export interface PendingTable {
    ref: string;
    name: string;
    scope: 'org' | 'personal' | null;
    fields: { key: string; name: string; type: string }[];
}

/** A table the proposal's steps use (`pending` for a staged one). */
export interface UsedTable {
    id: string;
    name: string;
    pending: boolean;
    newlyBound: boolean;
    stepIds: string[];
}

/** A change the assistant staged instead of making (proposalPreviewPayload / clientProposal). */
export interface FlowProposal {
    /** Null on the preview sent mid-turn; the one at the turn's end carries the revision id. */
    id: string | null;
    definition: FlowDefinition | null;
    baseDefinition: FlowDefinition | null;
    title: string | null;
    description: string | null;
    pendingDatatables: PendingTable[];
    usedDatatables: UsedTable[];
}

/** Everything a turn left for the person to review. */
export interface BuilderReview {
    plan: BuilderPlan | null;
    questions: BuilderQuestion[] | null;
    /** The approved plan whose build asked these questions; null for a plain planning round. */
    questionsPlanId: string | null;
    proposal: FlowProposal | null;
}

export const NO_REVIEW: BuilderReview = { plan: null, questions: null, questionsPlanId: null, proposal: null };

const STATUSES: readonly PlanStatus[] = ['review', 'building', 'paused', 'built'];
const lines = (v: unknown): string[] => field.strArray(v);

const readTable: (raw: unknown) => PlanTable = shapeOf({
    id: field.strOrNull,
    key: field.strOrNull,
    name: field.str(''),
    fields: shapeListOf({ name: field.str(''), type: field.str('') }),
});

/** A plan, or null without an id (nothing to approve by). */
export function readPlan(raw: unknown): BuilderPlan | null {
    const id = field.strOrNull(pick(raw, 'id'));
    if (!id) return null;
    const status = pick(raw, 'status');
    return {
        id,
        version: field.numOrNull(pick(raw, 'version')),
        title: field.str('')(pick(raw, 'title')),
        goal: field.str('')(pick(raw, 'goal')),
        steps: lines(pick(raw, 'steps')),
        assumptions: lines(pick(raw, 'assumptions')),
        prerequisites: lines(pick(raw, 'prerequisites')),
        tests: lines(pick(raw, 'tests')),
        datatables: field.list(readTable)(pick(raw, 'datatables')),
        useDatatables: field.list(readTable)(pick(raw, 'useDatatables')),
        status: STATUSES.find((s) => s === status) ?? null,
        pauseAfterStep: pick(raw, 'pauseAfterStep') === true,
    };
}

/** The questions with an id, a prompt and at least one option; null for none. */
export function readQuestions(raw: unknown): BuilderQuestion[] | null {
    const list = shapeListOf({ id: field.str(''), prompt: field.str(''), options: field.strArray, header: field.strOrNull })(raw);
    const usable = list.filter((q) => q.id && q.prompt && q.options.length);
    return usable.length ? usable : null;
}

const readPending = shapeListOf({
    ref: field.str(''),
    name: field.str(''),
    scope: (v: unknown) => (v === 'org' || v === 'personal' ? v : null),
    fields: shapeListOf({ key: field.str(''), name: field.str(''), type: field.str('') }),
});

const readUsed = shapeListOf({
    id: field.str(''),
    name: field.str(''),
    pending: field.bool(false),
    newlyBound: field.bool(false),
    stepIds: field.strArray,
});

export const readProposal: (raw: unknown) => FlowProposal | null = nullable((raw) => ({
    id: field.strOrNull(pick(raw, 'id')),
    definition: normalizeDefinitionShape(pick(raw, 'definition')),
    baseDefinition: normalizeDefinitionShape(pick(raw, 'baseDefinition')),
    title: field.strOrNull(pick(raw, 'title')),
    description: field.strOrNull(pick(raw, 'description')),
    pendingDatatables: readPending(pick(raw, 'pendingDatatables')),
    usedDatatables: readUsed(pick(raw, 'usedDatatables')),
}));

/** The session's review state; the questions' plan id from `questionsMeta` (the web's questionsPlanIdOf). */
export function readSnapshotReview(snapshot: unknown): BuilderReview {
    const questions = readQuestions(pick(snapshot, 'reviewQuestions'));
    const planId = field.strOrNull(pick(pick(snapshot, 'questionsMeta'), 'planId'));
    return {
        plan: readPlan(pick(snapshot, 'reviewPlan')),
        questions,
        questionsPlanId: questions && planId ? planId : null,
        proposal: readProposal(pick(snapshot, 'proposal')),
    };
}

export type ReviewAction = 'applyProposal' | 'discardProposal' | 'rejectPlan';

export interface ReviewResult {
    /** Apply of a proposal that created tables: the definition with the real table ids. */
    definition: FlowDefinition | null;
    createdDatatables: { name: string }[];
    keptDatatables: { name: string }[];
}

const named = shapeListOf({ name: field.str('') });

/** Record what the person did with a plan or a proposal (sessionSnapshot.js REVIEW_OUTCOMES). */
export async function postBuilderReview(automationId: string, action: ReviewAction, revisionId: string): Promise<ReviewResult> {
    const res = await api.post<unknown>(`/api/automation/builder/session/${encodeURIComponent(automationId)}/review`, { action, revisionId });
    const definition = pick(res, 'definition');
    return {
        definition: definition && typeof definition === 'object' ? normalizeDefinitionShape(definition) : null,
        createdDatatables: named(pick(res, 'createdDatatables')),
        keptDatatables: named(pick(res, 'keptDatatables')),
    };
}
