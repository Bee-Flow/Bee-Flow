/**
 * The per-person view choices kept with /ai/user-settings that only steer how
 * the app opens: the Cowork view after its introduction (./coworkViewSetting)
 * and the last chat opened (./lastUsedChatSetting). One schema fragment, one
 * read and one write, so the route carries each as a single line.
 */

import { coworkViewField, coworkViewKey, coworkViewOf } from './coworkViewSetting.mts';
import { lastUsedChatField, lastUsedChatKey, lastUsedChatOf, lastUsedChatValue } from './lastUsedChatSetting.mts';

/** The route's configStore (handed in, so the route's own store is the one written). */
type ConfigStore = { getConfig: (key: string) => Promise<unknown>; setConfig: (key: string, value: unknown) => Promise<unknown> };

/** The schema fields of POST /ai/user-settings. */
export const personalViewFields = { ...coworkViewField, ...lastUsedChatField };

type ViewBody = {
    coworkView?: Parameters<typeof coworkViewOf>[0];
    lastUsedChat?: Parameters<typeof lastUsedChatValue>[0];
};

/** What GET /ai/user-settings answers for them: null where the person has not chosen. */
export async function readPersonalViews(store: ConfigStore, userId: string) {
    return {
        coworkView: coworkViewOf(await store.getConfig(coworkViewKey(userId))), // null until the Cowork introduction played
        lastUsedChat: lastUsedChatOf(await store.getConfig(lastUsedChatKey(userId))), // null: the hub opens the direct chat
    };
}

/** Store the ones present in a POST body (already validated). */
export async function writePersonalViews(store: ConfigStore, userId: string, body: ViewBody): Promise<void> {
    if (body.coworkView !== undefined) await store.setConfig(coworkViewKey(userId), body.coworkView);
    if (body.lastUsedChat !== undefined) await store.setConfig(lastUsedChatKey(userId), lastUsedChatValue(body.lastUsedChat));
}
