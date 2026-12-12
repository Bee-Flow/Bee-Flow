/**
 * Whether the AI builder is offered the recipe tools of model tables in one turn
 * (app_preview_recipe, app_propose_column, app_set_recipe): only while the assistant in the query
 * editor is on for the app's organisation (queryAiSwitch.mts, which needs the warehouse switch too).
 * Off, the menu leaves them out, and so does the editor's note (each would only refuse).
 *
 *   const on = await recipeToolsForTurn(draftWrap);
 *   const tools = recipeToolMenu(menu, on);
 *
 * Prompt-cache discipline: the menu for a given input list and state is one frozen array, the same
 * object every turn; with the tools off it is the input menu without them, so the menu of a server
 * with every release switch off is the one it had before these tools existed.
 */

import { draftOrgId, type BuilderDraftLike } from '../codePolicy.mts';
import { queryAiSwitch } from './queryAiSwitch.mts';

/** The builder tools that read or change a model table's recipe (recipeTools.mts). */
export const RECIPE_TOOL_NAMES: readonly string[] = Object.freeze(['app_preview_recipe', 'app_propose_column', 'app_set_recipe']);

type Tool = { function?: { name?: string } };

const nameOf = (t: unknown): string => String((t as Tool | null)?.function?.name ?? '');

/** Whether the recipe tools are on for the organisation of this builder draft. */
export async function recipeToolsForTurn(wrap: BuilderDraftLike): Promise<boolean> {
    return (await queryAiSwitch.state(await draftOrgId(wrap))).on;
}

const offMenus = new WeakMap<readonly unknown[], readonly unknown[]>();

/** The turn's tool menu with the recipe tools as the switches allow: on, `menu` itself; off, `menu` without them. */
export function recipeToolMenu<T>(menu: readonly T[], on: boolean): readonly T[] {
    if (on) return menu;
    const hit = offMenus.get(menu);
    if (hit) return hit as readonly T[];
    const frozen = Object.freeze(menu.filter((t) => !RECIPE_TOOL_NAMES.includes(nameOf(t))));
    offMenus.set(menu, frozen);
    return frozen;
}
