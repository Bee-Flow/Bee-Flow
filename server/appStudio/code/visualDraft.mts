/**
 * An AI turn owns one private proposal. Only the server can start it. Neither
 * model arguments nor a rehydrated builder session can opt a draft into it.
 * The proposal contains hashes and versions, never a second mutable code tree.
 */
import type { CodeFile } from '../../stores/studioAppCode/codeStore.mts';
import type { ProposedTest } from '../../stores/studioAppCode/proposalTests.mts';

type Obj = Record<string, unknown>;
export type VisualRender = {
    revision: string;
    unavailable?: boolean;
    diagnostic?: string;
    asked?: boolean;
};
export type FailedProbe = {
    component: string; scope: string; step: number; path: string;
    mobile?: boolean; waiting?: boolean; invalid: boolean; invalidPlacement?: boolean; detail: string; asked?: boolean;
};
export type VisualDraft = {
    probes: Map<string, FailedProbe>;
    original: Obj;
    version: number;
    todos: unknown;
    files?: CodeFile[];
    errors: Map<string, string>;
    tests: Map<string, ProposedTest>;
    /** Saved checks requested for repair before this proposal existed. */
    repairIds?: ReadonlySet<string>;
    checked: Map<string, { revision?: number; release?: string; status: string; control?: number; component?: string; asked?: boolean }>;
    renders: Map<string, VisualRender>;
    repairs: number;
    buildRepairs?: number;
    failedReview?: string;
    structureAsked?: boolean;
    steps: Set<number>;
    attempts: Set<number>;
    internalOnly?: boolean;
    stopped?: boolean;
    visual: boolean;
};

const drafts = new WeakMap<object, VisualDraft>();

export function visualDraft(wrap: unknown): VisualDraft | undefined {
    return wrap && typeof wrap === 'object' ? drafts.get(wrap) : undefined;
}

export function startVisualDraft(wrap: object, def: Obj, version: number, todos: unknown): VisualDraft {
    const draft: VisualDraft = {
        original: structuredClone(def), version, todos: structuredClone(todos), errors: new Map(),
        probes: new Map(), tests: new Map(), checked: new Map(), renders: new Map(), repairs: 0, steps: new Set(), attempts: new Set(), visual: false,
    };
    drafts.set(wrap, draft);
    return draft;
}

export function releaseVisualDraft(wrap: object) {
    drafts.delete(wrap);
}

/** Separate any in-loop save (including app_finalize) from the one real commit. */
export function proposalSave(wrap: { version?: number | null }, proposal?: { cancelled: () => boolean }) {
    const draft = visualDraft(wrap);
    if (draft && !proposal) return { ok: true, staged: true as const };
    if (proposal && (!draft || wrap.version !== draft.version || proposal.cancelled())) {
        return { error: 'The proposal is no longer current.', stopped: true as const };
    }
}
