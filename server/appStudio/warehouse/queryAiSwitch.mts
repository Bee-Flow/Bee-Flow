/**
 * The switch of the AI in the query editor (featureSwitch.mts): the assistant that reads and changes
 * a model table's recipe, and the column suggestions it makes from a description in words. OFF unless
 * the operator turns it on (STUDIO_QUERY_AI_ENABLED), and per organisation the setting "query_ai".
 * It needs the warehouse (warehouseSwitch.mts): a recipe reads the rows a source loaded.
 *
 * With it off nothing of a recipe goes to the AI model provider: the three tools that read or
 * change a recipe refuse (recipeTools.mts) and the editor leaves the box for a description in
 * words out. A suggestion made from examples is computed by code on this server and needs no model,
 * so it stays on with the warehouse.
 */

import { defineSwitch } from '../featureSwitch.mts';
import { warehouseSwitch } from './warehouseSwitch.mts';

export const queryAiSwitch = defineSwitch({
    name: 'query_ai',
    env: 'STUDIO_QUERY_AI_ENABLED',
    defaultOn: false,
    label: 'The assistant in the query editor',
    requires: warehouseSwitch,
});

export const QUERY_AI_OFF = 'query_ai_off';

export type QueryAiAvailability = { ok: true } | { ok: false; code: typeof QUERY_AI_OFF; message: string };

/** Whether the assistant may read and change recipes for this organisation, and the sentence when it may not. */
export async function queryAiAvailability(orgId: string | null): Promise<QueryAiAvailability> {
    const state = await queryAiSwitch.state(orgId);
    return state.on ? { ok: true } : { ok: false, code: QUERY_AI_OFF, message: queryAiSwitch.offSentence(state) };
}
