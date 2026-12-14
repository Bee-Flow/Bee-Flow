/**
 * Which way a refresh of a model table ran and why, as its run record keeps it (`refresh_mode`,
 * dataJobQueue.mts): in parts over the rows that changed (refreshParts.mts), whole with the first
 * reason that held, or one period rebuilt (periodRebuild.mts). The Refreshes tab words the code in
 * the reader's language; `text` is the English sentence.
 */

import { createRequire } from 'node:module';
import type { RecipeWholeReason } from '../../core/dataEngine/recipeIncremental.mts';

/** Why a refresh ran whole, beside the reasons of the recipe (recipeIncremental.mts). */
export type RunWholeReason = 'parts_off' | 'first' | 'recipe_changed' | 'replaced' | 'held' | 'erased' | 'small' | 'load_running'
    | 'joined_changed' | 'many_changed' | 'parts_check' | 'approved' | 'storage';
export type ModeReason = RecipeWholeReason | RunWholeReason | 'changed' | 'period';

/**
 * Which way a refresh ran and why, as the run record keeps it (`refresh_mode`): a code the panel
 * words in the reader's language, the numbers in it, and the English sentence.
 */
export type RefreshMode = {
    mode: 'parts' | 'whole' | 'period'; reason: ModeReason; n?: number; table?: string; from?: string; to?: string; text: string;
    /** The month parts the table has after the refresh, when it is stored per month (monthParts.mts withStorage). */
    parts?: number;
};

const nodeRequire = createRequire(import.meta.url);
let english: Readonly<Record<string, string>> | null = null;

/** The English of a reason a refresh ran whole: the dictionary's own (i18n/defaults/en/studio_refresh.js), so the panel and the record agree. */
export function wholeText(reason: RecipeWholeReason | RunWholeReason): string {
    english ??= nodeRequire('../../i18n/defaults/en/studio_refresh.js') as Record<string, string>;
    return english[`studio_refresh.reason.${reason}`] ?? reason;
}

const fill = (text: string, o: { n?: number; table?: string }): string => text.replace('{n}', (o.n ?? 0).toLocaleString('en-US')).replace('{table}', o.table ?? '');

/** The record of a refresh that ran whole, and why. */
export function wholeMode(reason: RecipeWholeReason | RunWholeReason, o: { n?: number; table?: string } = {}): RefreshMode {
    const text = `Whole: ${fill(wholeText(reason), o)}.`;
    return { mode: 'whole', reason, ...(o.n !== undefined ? { n: o.n } : {}), ...(o.table !== undefined ? { table: o.table } : {}), text };
}

/** The record of a refresh in parts over `n` changed source rows. */
export function partsMode(n: number): RefreshMode {
    return { mode: 'parts', reason: 'changed', n, text: `In parts: ${n.toLocaleString('en-US')} changed rows.` };
}

/** The record of a period rebuilt, with the rows it wrote. */
export function periodMode(p: { from: string; to: string }, n: number): RefreshMode {
    return { mode: 'period', reason: 'period', n, from: p.from, to: p.to, text: `Rebuilt ${p.from} to ${p.to}: ${n.toLocaleString('en-US')} rows.` };
}
