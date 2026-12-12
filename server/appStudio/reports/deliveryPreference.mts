/**
 * A person's own say over the reports mailed to them: they switch every delivery of one app off (and
 * on again) for themselves. The owner switches a delivery off by turning its trigger off or taking its
 * recipient out; this is the recipient's side. Kept as one small record per app in the config store
 * (the ids of the people who opted out), read by every delivery run before it renders anything for
 * a person. The record goes with the app, and an erased account's id leaves it
 * (stores/studioReportState.mts).
 */

import { createRequire } from 'node:module';
import { optOutIds, optOutKey } from '../../stores/studioReportState.mts';

const nodeRequire = createRequire(import.meta.url);

type ConfigStore = { getConfig: (k: string) => Promise<unknown>; setConfig: (k: string, v: unknown) => Promise<void> };
const store = (): ConfigStore => nodeRequire('../../stores/configStore') as ConfigStore;

/** The most people one app keeps in its list. Past it the oldest are dropped: a list that grows without end is no preference. */
const MAX_OPT_OUTS = 5000;

async function readIds(appId: string): Promise<string[]> {
    return optOutIds(await store().getConfig(optOutKey(appId)));
}

/** The people of the app who do not want its reports mailed. */
export async function optedOut(appId: string): Promise<Set<string>> {
    return new Set(await readIds(appId));
}

/** Whether `userId` receives the app's reports (the default: yes). */
export async function delivers(appId: string, userId: string): Promise<boolean> {
    return !(await optedOut(appId)).has(userId);
}

/** Switch deliveries for `userId` on this app off (`deliver` false) or on again. */
export async function setDeliver(appId: string, userId: string, deliver: boolean): Promise<void> {
    const ids = (await readIds(appId)).filter((id) => id !== userId);
    if (!deliver) ids.push(userId);
    await store().setConfig(optOutKey(appId), { userIds: ids.slice(-MAX_OPT_OUTS) });
}
