// A model the assistant proposed in the builder chat (app_propose_model): the tables of things to split
// off a flat model table, with their keys, columns and counts. The table's screen and the Tables tab
// show it as a card with Apply and Dismiss; Apply goes through the same route as the "Make this a
// model" panel. Nothing is saved by the proposal. Kept in the tab's session storage like the column
// proposals, so a reload keeps the card until it is applied or dismissed.
import { useSyncExternalStore } from 'react';
import type { SplitRule } from '@/api/studioWarehouseSplit';
import { sessionList, toolAnswer } from './sessionList';

interface ModelProposalThing {
    key: string;
    name: string;
    columns: string[];
    rule: SplitRule;
    order?: string;
    unknown?: string;
}

export interface ModelProposal {
    tableId: string;
    things: ModelProposalThing[];
    grain: string[] | null;
    /** Per thing: the rows of its table, the keys whose rows disagree, the rows without a key. */
    counts: Array<{ key: string; rows: number; disagree: number; unknownRows: number }>;
    at: number;
}

const MAX_KEPT = 3;
const STORE_KEY = 'beeflow:studio:modelProposals';
const RULES: readonly string[] = ['newest', 'first', 'common'];

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

function thingOf(v: unknown): ModelProposalThing | null {
    if (!isObject(v) || typeof v.key !== 'string' || typeof v.name !== 'string' || !RULES.includes(String(v.rule))) return null;
    return {
        key: v.key, name: v.name, columns: strings(v.columns), rule: v.rule as SplitRule,
        ...(typeof v.order === 'string' ? { order: v.order } : {}), ...(typeof v.unknown === 'string' ? { unknown: v.unknown } : {}),
    };
}

function keptProposal(v: unknown): ModelProposal | null {
    if (!isObject(v) || typeof v.tableId !== 'string' || !Array.isArray(v.things)) return null;
    const things = v.things.map(thingOf).filter((x): x is ModelProposalThing => x !== null);
    if (!things.length) return null;
    const counts = (Array.isArray(v.counts) ? v.counts : []).filter(isObject).map((c) => ({ key: String(c.key), rows: num(c.rows), disagree: num(c.disagree), unknownRows: num(c.unknownRows) }));
    return { tableId: v.tableId, things, grain: Array.isArray(v.grain) ? strings(v.grain) : null, counts, at: num(v.at) };
}

const store = sessionList(STORE_KEY, keptProposal, MAX_KEPT);

/** The proposal in the result of a call of app_propose_model, or null. */
export function modelProposalFromToolCall(data: { name?: unknown; ok?: unknown; result?: unknown }, now: number = Date.now()): ModelProposal | null {
    const answer = toolAnswer(data, 'app_propose_model');
    return answer && isObject(answer.proposal) ? keptProposal({ ...answer.proposal, at: now }) : null;
}

/** A new proposal for a table replaces the one before it. */
export function publishModelProposal(p: ModelProposal): void {
    store.set([...store.get().filter((x) => x.tableId !== p.tableId), p]);
}

export function dismissModelProposal(p: ModelProposal): void {
    store.set(store.get().filter((x) => x !== p));
}

/** For tests: forget every proposal. */
export function resetModelProposals(): void {
    store.set([]);
}

/** The proposals, for one model table or (without a table) all of them. */
export function useModelProposals(tableId?: string): ModelProposal[] {
    const all = useSyncExternalStore(store.subscribe, store.get, store.get);
    return tableId ? all.filter((p) => p.tableId === tableId) : all;
}
