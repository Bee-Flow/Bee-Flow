/**
 * The per-person view choices kept with /ai/user-settings that only steer how
 * the app opens: the Cowork view after its introduction (./coworkViewSetting),
 * the last chat opened (./lastUsedChatSetting), the places kept in the menu
 * (./menuPinsSetting) and the person's own menu (./menuLayoutSetting). One schema fragment, one
 * read and one write, so the route carries each as a single line. The apps switched off in the Apps
 * picker (./disabledAppsSetting) ride along: a per-person choice of the same kind, read the same way.
 */

import { coworkOrbKey, coworkOrbOf, coworkViewField, coworkViewKey, coworkViewOf } from './coworkViewSetting.mts';
import { disabledAppsField, disabledAppsOf, disabledAppsSettingKey, disabledAppsValue } from './disabledAppsSetting.mts';
import { lastUsedChatField, lastUsedChatKey, lastUsedChatOf, lastUsedChatValue } from './lastUsedChatSetting.mts';
import { menuLayoutField, menuLayoutKey, menuLayoutOf, menuLayoutValue, type MenuLayout } from './menuLayoutSetting.mts';
import { menuPinsField, menuPinsKey, menuPinsOf } from './menuPinsSetting.mts';

/** The route's configStore (handed in, so the route's own store is the one written). */
type ConfigStore = { getConfig: (key: string) => Promise<unknown>; setConfig: (key: string, value: unknown) => Promise<unknown> };

/** The schema fields of POST /ai/user-settings. */
export const personalViewFields = { ...coworkViewField, ...lastUsedChatField, ...menuPinsField, ...menuLayoutField, ...disabledAppsField };

type ViewBody = {
    coworkView?: Parameters<typeof coworkViewOf>[0];
    coworkOrb?: ReturnType<typeof coworkOrbOf>;
    lastUsedChat?: Parameters<typeof lastUsedChatValue>[0];
    menuPins?: string[];
    menuLayout?: MenuLayout;
    disabledApps?: string[] | null;
};

/** What GET /ai/user-settings answers for them: null where the person has not chosen. */
export async function readPersonalViews(store: ConfigStore, userId: string) {
    return {
        coworkView: coworkViewOf(await store.getConfig(coworkViewKey(userId))), // null until the Cowork introduction played
        coworkOrb: coworkOrbOf(await store.getConfig(coworkOrbKey(userId))),
        lastUsedChat: lastUsedChatOf(await store.getConfig(lastUsedChatKey(userId))), // null: the hub opens the direct chat
        menuPins: menuPinsOf(await store.getConfig(menuPinsKey(userId))), // null: nothing kept in the menu yet
        menuLayout: menuLayoutOf(await store.getConfig(menuLayoutKey(userId))), // null: the menu was never arranged
        disabledApps: disabledAppsOf(await store.getConfig(disabledAppsSettingKey(userId))), // null: nothing switched off
    };
}

/** Store the ones present in a POST body (already validated). */
export async function writePersonalViews(store: ConfigStore, userId: string, body: ViewBody): Promise<void> {
    if (body.coworkView !== undefined) await store.setConfig(coworkViewKey(userId), body.coworkView);
    if (body.coworkOrb !== undefined) await store.setConfig(coworkOrbKey(userId), coworkOrbOf(body.coworkOrb));
    if (body.lastUsedChat !== undefined) await store.setConfig(lastUsedChatKey(userId), lastUsedChatValue(body.lastUsedChat));
    if (body.menuPins !== undefined) await store.setConfig(menuPinsKey(userId), menuPinsOf(body.menuPins));
    if (body.menuLayout !== undefined) await store.setConfig(menuLayoutKey(userId), menuLayoutValue(body.menuLayout));
    if (body.disabledApps !== undefined) await store.setConfig(disabledAppsSettingKey(userId), disabledAppsValue(body.disabledApps));
}
