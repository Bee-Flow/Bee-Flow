/**
 * App Studio Builder: the confirmation card of a held change and what a held change keeps, shared
 * by heldChanges.mts (data, roles, the live app's check) and heldCode.mts (what app code reaches).
 */

import { sayTurnLine } from './turnLine.mts';

type Obj = Record<string, unknown>;

/** A proposal card also lists its changes, so the panel can show each one before and after. */
export type CardChange = { test: string; path: string; before: string; after: string };
export type ConfirmCard = { id: string; header: string; prompt: string; options: string[]; changes?: CardChange[] };
/**
 * `acks`: a data model save the check of the live app held; the keys the card listed (see holdGoLiveSave).
 * `widens`: a call held because app code would reach more after it (see holdCodeWidening).
 */
/** `apply`: the card's "apply" answer in the person's language, as the card showed it (see localCard). */
export type HeldChange = { name: string; args: Obj; prompt: string; acks?: string[]; widens?: string[]; apply?: string };

export type Send = (event: string, data: unknown) => void;
/** `steps`: the turn's step rows, kept in the session snapshot (./turnRecord.mts). */
export type TurnLike = { heldChange: HeldChange | null; toolCallCount: number; mutatingToolCalls: number; builtThisTurn: boolean; persistBroken: boolean; steps?: import('./turnRecord.mts').SavedStep[] };

export const APPLY = 'Apply this change';
export const SKIP = 'Leave it as it is';

/** The card's words in the person's language, said once per turn (heldCardWords) and kept on the draft as `_cardWords`. */
export type CardWords = { apply: string; skip: string; headers: Record<string, string>; code: Record<string, string> };
const HEADER_KEYS: Record<string, string> = {
    'Confirm change': 'studio_builder_lines.held_header',
    'Confirm change to the live app': 'studio_builder_lines.held_header_live',
    'Confirm change to app code': 'studio_builder_lines.held_header_code',
    'Confirm test change': 'studio_builder_lines.held_header_test',
    'Approve screen baseline': 'studio_builder_lines.held_header_baseline',
};

/** The card's buttons and titles in `locale` (./turnLine.mts; `getTranslate` as there). */
export async function heldCardWords(locale: string | null | undefined, getTranslate?: Parameters<typeof sayTurnLine>[2]): Promise<CardWords> {
    const say = (key: string) => sayTurnLine(locale, { key }, getTranslate);
    const headers: Record<string, string> = {};
    for (const [en, key] of Object.entries(HEADER_KEYS)) headers[en] = await say(key);
    const code: Record<string, string> = {};
    for (const key of ['live', 'ai', 'external', 'separate']) code[key] = await say('studio_builder_lines.code_' + key);
    return { apply: await say('studio_builder_lines.held_apply'), skip: await say('studio_builder_lines.held_skip'), headers, code };
}

export const wordsOf = (draft: unknown): CardWords | null => {
    const w = isObj(draft) ? draft._cardWords : null;
    return isObj(w) && typeof w.apply === 'string' && typeof w.skip === 'string' && isObj(w.headers) ? w as CardWords : null;
};

/** The card as the person reads it: its buttons and title in their language when the turn said them. */
export function localCard(card: ConfirmCard, draft: unknown): ConfirmCard {
    const w = wordsOf(draft);
    if (!w) return card;
    return { ...card, header: w.headers[card.header] ?? card.header, options: card.options.map((o) => (o === APPLY ? w.apply : o === SKIP ? w.skip : o)) };
}

/** What the held change keeps of the card: its "apply" answer as the person saw it. */
export const appliedAs = (draft: unknown): { apply?: string } => {
    const w = wordsOf(draft);
    return w && w.apply !== APPLY ? { apply: w.apply } : {};
};

/** The tool result's step row reads "this waits for your confirmation" in the person's language (turnLine.mts). */
export const WAITS_MSG = { key: 'studio_builder_lines.held_waits' } as const;

/** The arguments of a held call are kept in the session snapshot; a larger call is split instead. */
export const MAX_HELD_ARGS_CHARS = 32_000;

export const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
export const oneLine = (t: unknown): string => String(t ?? '').replace(/\s+/g, ' ').trim();
