/**
 * A data model save that changes what the app definition refers to rewrites the definition in
 * the same transaction (a renamed field key in a binding, a removed table's dataset). The rewrite
 * is stored as the next definition version (stores/studioApp/apps.js rewriteDefinitionWith), and
 * the save answers that version: the editor that saved the model adopts the rewritten definition,
 * and every other writer (another tab, the AI builder) finds a newer version at its next save and
 * rebases onto it.
 *
 * DEFINITION_REWRITES is the list of rewrites a model change runs, in order. It is empty: no
 * model change rewrites the definition yet, so no save reads or writes the definition. A rewrite
 * joins by adding a function here; it answers the definition unchanged (the same content) when
 * the change does not concern it.
 */

type Obj = Record<string, unknown>;

/** The model change a rewrite reads: the model before the save and the model saved. */
export interface ModelChange { previousModel: Obj; model: Obj }

/** One rewrite of the definition for a model change; answers the definition to store. */
export type DefinitionRewrite = (definition: Obj, change: ModelChange) => Obj;

/** The store's writer on the save's transaction (studioAppStore.rewriteDefinitionWith). */
export type RewriteDefinitionWith = (
    client: unknown, appId: string, ownerId: string, rewrite: (definition: Obj) => Obj,
) => Promise<{ version: number; definition: Obj } | null>;

/** What the save hands the rewriter: the app, its owner and the model change. */
export interface ModelSaved extends ModelChange { appId: string; ownerId: string }

export const DEFINITION_REWRITES: readonly DefinitionRewrite[] = Object.freeze([]);

/** `definition` after every rewrite, in order. */
export function applyRewrites(definition: Obj, change: ModelChange, rewrites: readonly DefinitionRewrite[]): Obj {
    return rewrites.reduce((def, rewrite) => rewrite(def, change), definition);
}

/**
 * The data model save's rewriter over the store's writer: null without a rewrite to run (nothing
 * is read), else the stored definition and its version when a rewrite changed it.
 */
export function makeDefinitionRewriter(write: RewriteDefinitionWith, rewrites: readonly DefinitionRewrite[] = DEFINITION_REWRITES) {
    return async (client: unknown, saved: ModelSaved): Promise<{ version: number; definition: Obj } | null> => {
        if (!rewrites.length) return null;
        const change = { previousModel: saved.previousModel, model: saved.model };
        return write(client, saved.appId, saved.ownerId, (def) => applyRewrites(def, change, rewrites));
    };
}
