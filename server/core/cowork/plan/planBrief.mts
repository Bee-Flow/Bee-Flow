/**
 * Which instructions a plan was made from, as a hash: the sentence of the item, the apps it may use and the AI it
 * thinks with, which are what its steps are made from (usecases/coworkPlanner.mts). A plan made from other
 * instructions than the saved ones does something else than its owner reads under What, so it cannot be approved
 * (usecases/coworkPlan.mts). A name, a time or a recipient says nothing about it.
 */

import { createHash } from 'node:crypto';

export interface BriefItem { prompt?: string | null; enabledApps?: readonly string[] | null; modelTier?: string | null }

export function briefHashOf(item: BriefItem): string {
    const apps = Array.isArray(item.enabledApps) ? [...item.enabledApps].sort() : null;
    const tier = item.modelTier && item.modelTier !== 'auto' ? item.modelTier : null;
    return createHash('sha256').update(JSON.stringify([(item.prompt ?? '').trim(), apps, tier])).digest('hex');
}

/** The plan was made from other instructions than the item's saved ones. Not known (none recorded) is not older. */
export const madeFromOther = (item: BriefItem, madeFrom: string | null | undefined): boolean => !!madeFrom && madeFrom !== briefHashOf(item);
