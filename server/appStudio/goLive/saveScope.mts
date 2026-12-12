/**
 * Who stands behind a data model save the check of the live app looks at (./modelGate.mts), for a
 * save that carries no answers of its own (the AI builder's tools pass none):
 *
 *   builder     a call of the in-product AI builder. A refusal is kept here, so the builder can
 *               hold the call for the user's confirmation instead of reporting a failure
 *               (usecases/ai/appStudioBuilder/heldChanges.mts).
 *   confirmed   the held call, run again because the user answered "apply" on the card: the
 *               acknowledgements the card listed count as theirs.
 *
 * Outside both (MCP, an import) nobody can answer, and the refusal says where a person does.
 */

import { AsyncLocalStorage } from 'node:async_hooks';

export type HeldRefusal = { code: string; message: string; outcome: string; missingAcks: string[]; lines: Array<{ key: string; code: string; need: string; text: string }> };

export type SaveScope =
    | { kind: 'builder'; refusal: HeldRefusal | null }
    | { kind: 'confirmed'; actorId: string; acks: string[] };

const scopes = new AsyncLocalStorage<SaveScope>();

/** The scope of the save running now, or null. */
export function saveScope(): SaveScope | null {
    return scopes.getStore() ?? null;
}

/** Runs one builder call; answers its result and the refusal of the check of the live app, if any. */
export async function inBuilderCall<T>(fn: () => Promise<T>): Promise<{ value: T; refusal: HeldRefusal | null }> {
    const scope: SaveScope = { kind: 'builder', refusal: null };
    const value = await scopes.run(scope, fn);
    return { value, refusal: scope.refusal };
}

/** Runs the held call the user confirmed: the keys they saw on the card count as acknowledged by them. */
export function asConfirmed<T>(actorId: string, acks: string[], fn: () => Promise<T>): Promise<T> {
    return scopes.run({ kind: 'confirmed', actorId, acks: [...acks] }, fn);
}
