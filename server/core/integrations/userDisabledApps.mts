// @typecheck strict
/**
 * The apps a person switched OFF in the Apps picker, stored next to their enabled-apps list.
 *
 * The saved enabled-apps list (`enabled_apps_user_<id>`) carries no marker of which apps existed when it was saved, so
 * both app gates keep every auto-enabled app (Outlook, OneDrive, maps, web search, ...) on whatever that list says:
 * leaving one out of an old list says nothing. Switching one off in the picker therefore did nothing on the server.
 * The picker now also saves the apps it switched off (`disabled_apps_user_<id>`), and an app in that list is off.
 *
 * An app that is in the enabled list as well is on: the enabled list is the newer word when a client that knows
 * nothing of this list (the settings screen, the mobile app) switches it back on. A person without the list behaves
 * exactly as before.
 */
import { listHasIntegration } from './integrationIdAliases.mts';

/** The config key of a person's switched-off apps. */
export function disabledAppsKey(userId: string): string {
    return `disabled_apps_user_${userId}`;
}

/** The stored list as an array of ids, or null when there is none (an old save, a broken value). */
export function parseDisabledApps(value: unknown): string[] | null {
    if (!Array.isArray(value)) return null;
    const ids = value.filter((v): v is string => typeof v === 'string' && v.length > 0);
    return ids.length ? ids : null;
}

/** Did this person switch the app off? `enabledApps` is their saved enabled list (null = none saved). */
export function isSwitchedOffByUser(disabledApps: string[] | null, enabledApps: unknown, appId: string): boolean {
    if (!disabledApps || !listHasIntegration(disabledApps, appId)) return false;
    return !(Array.isArray(enabledApps) && listHasIntegration(enabledApps, appId));
}
