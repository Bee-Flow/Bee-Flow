/**
 * A staged proposal, read: which steps it adds, removes or changes against
 * the draft it was staged on, which fields of a changed step move, and the
 * definition Apply makes once the person unticked some fields. Ports of the
 * web's Builder/chat/proposalChanges.ts and pendingTables.ts
 * (hasPendingDatatableRefs), plus the rows ProposalCard.tsx draws, laid out
 * for @/shared/builder's ProposalCard. Pinned by proposal.lockstep.test.ts.
 */

import type { FlowProposal } from '@/features/flow-editor/api';
import { deepEqual } from '@/features/flow-editor/formState';
import { nodeTypeLabel, type FlowDefinition, type FlowStep, type Translate } from '@/features/flow-editor/model';
import type { ProposalRow, ProposalView } from '@/shared/builder';

import { describeBinding, fieldPathLabel, plainTerm, stepLabelsOf, type StepLabels } from './plainVocabulary';

export interface ProposalChange {
    id: string;
    scope: string;
    kind: 'added' | 'changed' | 'removed';
    label: string | undefined;
    before?: FlowStep;
    after?: FlowStep;
}

export interface FieldChange {
    path: string[];
    before: unknown;
    after: unknown;
}

type Tree = Record<string, unknown>;
type Graph = Partial<FlowDefinition>;

function graphNodes(d: Graph): FlowStep[] {
    return [d.trigger, ...(d.triggers || []), ...(d.steps || [])].filter(Boolean) as FlowStep[];
}

function stepLabel(step: FlowStep): string | undefined {
    return (step.label as string | undefined) || step.type || (step as { kind?: string }).kind;
}

function diffGraph(changes: ProposalChange[], a: Graph = {}, b: Graph = {}, scope = ''): void {
    const before = graphNodes(a);
    const after = graphNodes(b);
    for (const step of after) {
        const old = before.find((s) => s.id === step.id);
        if (!old || !deepEqual(old, step)) changes.push({ id: step.id, scope, kind: old ? 'changed' : 'added', label: stepLabel(step), before: old, after: step });
    }
    for (const step of before) if (!after.some((s) => s.id === step.id)) changes.push({ id: step.id, scope, kind: 'removed', label: stepLabel(step), before: step });
    for (const key of new Set([...Object.keys(a.layers || {}), ...Object.keys(b.layers || {})])) diffGraph(changes, a.layers?.[key], b.layers?.[key], key);
}

export function proposalChanges(base: Graph | null | undefined, next: Graph | null | undefined): ProposalChange[] {
    const changes: ProposalChange[] = [];
    diffGraph(changes, base || {}, next || {});
    return changes;
}

/** Any object, read field by field. */
const isRecord = (value: unknown): value is Tree => !!value && typeof value === 'object';

const isTree = (value: unknown): value is Tree => !!value && typeof value === 'object' && !Array.isArray(value) && !(value as Tree).kind;

// A binding is one editable field, not separate kind/path/value edits.
function fieldChanges(before: unknown, after: unknown, path: string[] = []): FieldChange[] {
    if (deepEqual(before, after)) return [];
    if (isTree(before) && isTree(after)) {
        return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap((key) => fieldChanges(before[key], after[key], [...path, key]));
    }
    return [{ path, before, after }];
}

export function proposalFields(change: ProposalChange): FieldChange[] {
    if (change.kind !== 'changed') return [];
    const before: Tree = isRecord(change.before) ? change.before : {};
    const after: Tree = isRecord(change.after) ? change.after : {};
    return ['settings', 'input'].flatMap((key) => fieldChanges(before[key] || {}, after[key] || {}, [key]));
}

export const fieldKey = (change: ProposalChange, field: FieldChange): string => `${change.scope}:${change.id}:${field.path.join('.')}`;

/** The proposal's definition with every unticked field put back as it was. */
export function reviewedProposal(proposal: { definition: Graph; baseDefinition?: Graph | null }, excluded: Set<string>): FlowDefinition {
    const definition = structuredClone(proposal.definition) as FlowDefinition;
    for (const change of proposalChanges(proposal.baseDefinition, proposal.definition)) {
        const graph = change.scope ? definition.layers?.[change.scope] : definition;
        const node = graph ? graphNodes(graph).find((n) => n?.id === change.id) : undefined;
        if (!isRecord(node)) continue;
        for (const field of proposalFields(change)) {
            if (!excluded.has(fieldKey(change, field))) continue;
            let target: Tree = node;
            for (const key of field.path.slice(0, -1)) {
                target[key] ||= {};
                target = target[key] as Tree;
            }
            const key = field.path.at(-1) as string;
            if (field.before === undefined) delete target[key];
            else target[key] = structuredClone(field.before);
        }
    }
    return definition;
}

const PENDING_RE = /^pending:[1-9]\d{0,2}$/;
const isPendingDatatableId = (id: unknown): boolean => typeof id === 'string' && PENDING_RE.test(id);

/** A staged table id anywhere in the definition (any key named datatableId). */
export function hasPendingDatatableRefs(value: unknown): boolean {
    if (Array.isArray(value)) return value.some(hasPendingDatatableRefs);
    if (!value || typeof value !== 'object') return false;
    return Object.entries(value as Tree).some(([key, child]) => (key === 'datatableId' && isPendingDatatableId(child)) || hasPendingDatatableRefs(child));
}

/** Every step's label by id, from the proposal and what it replaces (a removed step keeps its name). */
function labelsOf(proposal: FlowProposal, t: Translate): StepLabels {
    const all: StepLabels = new Map();
    const add = (def: Graph | null | undefined) => {
        if (!def) return;
        for (const [id, label] of stepLabelsOf(def, t)) if (!all.has(id)) all.set(id, label);
        for (const layer of Object.values(def.layers || {})) add(layer);
    };
    add(proposal.definition);
    add(proposal.baseDefinition);
    return all;
}

function stepName(change: ProposalChange, labels: StepLabels, t: Translate): string {
    const step = change.after || change.before;
    if (step?.label) return String(step.label);
    return labels.get(change.id) || nodeTypeLabel(step?.type ?? '', t) || plainTerm('a_step', t);
}

function scopeName(proposal: FlowProposal, scope: string): string {
    if (!scope) return '';
    const layer = proposal.definition?.layers?.[scope] || proposal.baseDefinition?.layers?.[scope];
    return typeof layer?.title === 'string' ? layer.title : '';
}

function tableOf(proposal: FlowProposal, change: ProposalChange, t: Translate): string | null {
    if (change.after?.type !== 'datatable') return null;
    const used = proposal.usedDatatables.find((u) => u.stepIds.includes(change.id));
    if (!used) return null;
    const name = used.pending ? t('automations.assistant.table_new_label', '{name} (new)', { name: used.name }) : used.name;
    return t('automations.assistant.table_label', 'Table: {name}', { name });
}

const KIND_WORDS: Record<ProposalChange['kind'], [string, string]> = {
    added: ['automations.assistant.added', 'New step'],
    removed: ['automations.assistant.removed', 'Removed step'],
    changed: ['automations.assistant.changed', 'Settings changed'],
};

/** The proposal as the card draws it: one row per change, its fields in words, and its tables. */
export function proposalView(proposal: FlowProposal, t: Translate): ProposalView {
    const labels = labelsOf(proposal, t);
    const rows: ProposalRow[] = proposalChanges(proposal.baseDefinition, proposal.definition).map((c) => {
        const where = scopeName(proposal, c.scope);
        const [key, en] = KIND_WORDS[c.kind];
        return {
            key: `${c.scope}:${c.id}`,
            kind: c.kind,
            title: stepName(c, labels, t),
            detail: `${where ? `${where} · ` : ''}${t(key, en)}`,
            note: tableOf(proposal, c, t),
            fields: proposalFields(c).map((f) => ({
                key: fieldKey(c, f),
                name: fieldPathLabel(f.path),
                before: describeBinding(f.before, labels, t),
                after: describeBinding(f.after, labels, t),
            })),
        };
    });
    const usedRefs = new Set(proposal.usedDatatables.map((u) => u.id));
    return {
        rows,
        newTables: proposal.pendingDatatables.map((p) => ({
            key: p.ref, name: p.name, scope: p.scope, columns: p.fields.map((f) => `${f.name} · ${f.type}`), unused: !usedRefs.has(p.ref),
        })),
        usedTables: proposal.usedDatatables.filter((u) => !u.pending).map((u) => ({ key: u.id, name: u.name, newlyBound: u.newlyBound })),
    };
}
