/**
 * App Studio Builder: the calls ./heldChanges.mts answers without a confirmation card, because the
 * person decides them somewhere else.
 *
 *   sourceTableRefusal(name, args, draft)  app_remove_table on the raw table a source loads: that
 *                                          table goes with its source, in Data → Sources
 *   REMOVE_IN_SOURCES                      where a person removes a source, for every refusal of one
 *   runAsBuilder(...)                      a builder's call (not the owner's): no card, since the
 *                                          person cannot answer for the owner
 */

import { codeWidening } from '../../../appStudio/codeReachPolicy.mts';
import { isBuilderTurn, ownerOnlyRefusal } from '../../../appStudio/builderTools/builderTurnRights.mts';
import { REMOVE_IN_SOURCES, sourceTableRefusal as refuseSourceTable } from '../../../appStudio/builderTools/sourceTable.mts';
import { isObj, oneLine } from './heldCard.mts';

type Obj = Record<string, unknown>;

export { REMOVE_IN_SOURCES };

/**
 * app_remove_table on the raw table a source loads: that table goes with its source, never on its
 * own (appStudio/builderTools/sourceTable.mts, which the tool itself refuses with too). Answered
 * here before a confirmation card is drawn. Null for any other call.
 */
export function sourceTableRefusal(name: string, args: unknown, draft: { dataModel?: unknown }): Obj | null {
    if (name !== 'app_remove_table' || !isObj(args)) return null;
    return refuseSourceTable(draft.dataModel, args.tableId, { offerRemoveSource: !isBuilderTurn(draft) });
}

/**
 * A builder's call (not the owner's). What the check of the live app asks waits for the owner in the
 * save (./builderSaves.mts); a call after which app code reaches more is undone and answered with
 * the owner-only sentence, as letting code reach more is the owner's word.
 */
export async function runAsBuilder<R>(name: string, args: unknown, draftWrap: Obj, before: unknown, apply: (n: string, a: unknown, d: unknown) => Promise<R>): Promise<R | Obj> {
    const value = await apply(name, args, draftWrap);
    if (before === undefined || !isObj(value) || value.error) return value;
    const widened = codeWidening(before, draftWrap.def);
    if (!widened.length) return value;
    draftWrap.def = before;
    const refusal = ownerOnlyRefusal();
    return { ...refusal, error: `${refusal.error} ${widened.slice(0, 4).map(oneLine).join(' ')}` };
}
