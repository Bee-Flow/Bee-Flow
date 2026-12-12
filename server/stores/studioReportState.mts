/**
 * The records App Studio keeps per app about its reports in the config store, and when they go:
 *
 *   studio_report_delivery_optout:<appId>          { userIds }: the people who switched the app's mailed reports off
 *   studio_report_threshold:<appId>:<triggerId>    the last reading of a threshold trigger (met or not, and against which limit)
 *   studio_report_delivered:<appId>:<hash>         when a report last went to the same people (a repeat is held back)
 *
 *   forgetAppReports(appId)                 all three go with the app (stores/studioApp/deleteApp.js)
 *   eraseOptOutsOf(userId)                  a person's id leaves every opt-out record when the account is erased
 *                                           (stores/user/usersDeleteSteps.js)
 *   forgetThresholdsExcept(appId, keep)     the state of a threshold trigger the published app no longer arms
 *                                           goes when the triggers are armed again (appStudio/triggers/triggerSync.mts)
 *
 * The key words live here only: the feature code builds its keys with the functions below.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export type ReportStateStore = {
    getConfigFresh: (k: string) => Promise<unknown>;
    setConfig: (k: string, v: unknown) => Promise<void>;
    deleteConfig: (k: string) => Promise<unknown>;
    listKeysWithPrefix: (prefix: string) => Promise<string[]>;
};
const configStore = (): ReportStateStore => nodeRequire('./configStore') as ReportStateStore;

const OPT_OUT = 'studio_report_delivery_optout:';
const THRESHOLD = 'studio_report_threshold:';
const DELIVERED = 'studio_report_delivered:';

export const optOutKey = (appId: string): string => `${OPT_OUT}${appId}`;
export const thresholdKey = (appId: string, triggerId: string): string => `${THRESHOLD}${appId}:${triggerId}`;
export const deliveredKey = (appId: string, hash: string): string => `${DELIVERED}${appId}:${hash}`;

/** The ids of an opt-out record. */
export function optOutIds(value: unknown): string[] {
    const ids = value && typeof value === 'object' ? (value as { userIds?: unknown }).userIds : null;
    return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : [];
}

/** Delete every key under `prefix`, in key order; answers how many went. */
async function deleteUnder(prefix: string, store: ReportStateStore, keep: (key: string) => boolean = () => false): Promise<number> {
    let n = 0;
    for (const key of [...await store.listKeysWithPrefix(prefix)].sort()) {
        if (keep(key)) continue;
        await store.deleteConfig(key);
        n += 1;
    }
    return n;
}

/** The report records of an app that is deleted: its opt-outs, its threshold states, its delivery marks. */
export async function forgetAppReports(appId: string, store: ReportStateStore = configStore()): Promise<number> {
    await store.deleteConfig(optOutKey(appId));
    return 1 + await deleteUnder(`${THRESHOLD}${appId}:`, store) + await deleteUnder(`${DELIVERED}${appId}:`, store);
}

/** Take a person out of every app's opt-out record (a record left empty goes); answers how many records named them. */
export async function eraseOptOutsOf(userId: string, store: ReportStateStore = configStore()): Promise<number> {
    let n = 0;
    for (const key of [...await store.listKeysWithPrefix(OPT_OUT)].sort()) {
        const ids = optOutIds(await store.getConfigFresh(key));
        if (!ids.includes(userId)) continue;
        const rest = ids.filter((id) => id !== userId);
        if (rest.length) await store.setConfig(key, { userIds: rest });
        else await store.deleteConfig(key);
        n += 1;
    }
    return n;
}

/** Delete the threshold states of an app whose trigger is not in `keep`; answers how many went. */
export async function forgetThresholdsExcept(appId: string, keep: readonly string[], store: ReportStateStore = configStore()): Promise<number> {
    const kept = new Set(keep.map((id) => thresholdKey(appId, id)));
    return deleteUnder(`${THRESHOLD}${appId}:`, store, (key) => kept.has(key));
}
