/**
 * App Studio Builder: the confirmation card of a held change and what a held change keeps, shared
 * by heldChanges.mts (data, roles, the live app's check) and heldCode.mts (what app code reaches).
 */

type Obj = Record<string, unknown>;

/** A proposal card also lists its changes, so the panel can show each one before and after. */
export type CardChange = { test: string; path: string; before: string; after: string };
export type ConfirmCard = { id: string; header: string; prompt: string; options: string[]; changes?: CardChange[] };
/**
 * `acks`: a data model save the check of the live app held; the keys the card listed (see holdGoLiveSave).
 * `widens`: a call held because app code would reach more after it (see holdCodeWidening).
 */
export type HeldChange = { name: string; args: Obj; prompt: string; acks?: string[]; widens?: string[] };

export type Send = (event: string, data: unknown) => void;
/** `steps`: the turn's step rows, kept in the session snapshot (./turnRecord.mts). */
export type TurnLike = { heldChange: HeldChange | null; toolCallCount: number; mutatingToolCalls: number; builtThisTurn: boolean; persistBroken: boolean; steps?: import('./turnRecord.mts').SavedStep[] };

export const APPLY = 'Apply this change';
export const SKIP = 'Leave it as it is';
/** The arguments of a held call are kept in the session snapshot; a larger call is split instead. */
export const MAX_HELD_ARGS_CHARS = 32_000;

export const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
export const oneLine = (t: unknown): string => String(t ?? '').replace(/\s+/g, ' ').trim();
