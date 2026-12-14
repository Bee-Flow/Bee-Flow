// A column the assistant proposed in the builder chat (app_propose_column), kept for the query editor:
// the tool answers with the formula, the step to add and the counts over the whole column, and the
// editor of that model table shows it as a card with "Use this column". Nothing is saved by the
// proposal; the person adds the step and saves the steps themselves. The proposals stay in the tab's
// session storage, so a reload of the page keeps a card until it is used or dismissed.
import { useSyncExternalStore } from 'react';
import { sessionList, toolAnswer } from './sessionList';

export interface ColumnProposal {
    tableId: string | null;
    /** The step (from 0) the column goes after. */
    upTo: number | null;
    name: string;
    expr: string;
    /** The step to add: `{ derive: { <name>: <formula> } }`. */
    step: Record<string, unknown>;
    type: string | null;
    rows: number | null;
    filled: number | null;
    capped: boolean;
    /** When it came, to tell one proposal from the next. */
    at: number;
}

const MAX_KEPT = 5;
const STORE_KEY = 'beeflow:studio:columnProposals';

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const count = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** A proposal from the tool's answer or from the session storage, or null for anything else. */
function keptProposal(v: unknown): ColumnProposal | null {
    if (!isObject(v) || typeof v.name !== 'string' || typeof v.expr !== 'string' || !isObject(v.step)) return null;
    return {
        tableId: typeof v.tableId === 'string' ? v.tableId : null, upTo: count(v.upTo), name: v.name, expr: v.expr, step: v.step,
        type: typeof v.type === 'string' ? v.type : null, rows: count(v.rows), filled: count(v.filled), capped: v.capped === true, at: count(v.at) ?? 0,
    };
}

const store = sessionList(STORE_KEY, keptProposal, MAX_KEPT);

/** The proposal in the result of a call of app_propose_column (its `result` is the tool's answer as JSON text), or null. */
export function proposalFromToolCall(data: { name?: unknown; ok?: unknown; result?: unknown }, now: number = Date.now()): ColumnProposal | null {
    const answer = toolAnswer(data, 'app_propose_column');
    return answer && isObject(answer.proposal) ? keptProposal({ ...answer.proposal, at: now }) : null;
}

export function publishColumnProposal(p: ColumnProposal): void {
    store.set([...store.get().filter((x) => !(x.tableId === p.tableId && x.name === p.name)), p]);
}

export function dismissColumnProposal(p: ColumnProposal): void {
    store.set(store.get().filter((x) => x !== p));
}

/** For tests: forget every proposal. */
export function resetColumnProposals(): void {
    store.set([]);
}

/** The proposals for one model table, newest last. */
export function useColumnProposals(tableId: string): ColumnProposal[] {
    const all = useSyncExternalStore(store.subscribe, store.get, store.get);
    return all.filter((p) => p.tableId === tableId);
}
