/**
 * The apps a person switched off in the Apps picker, part of GET/POST /ai/user-settings and stored next to
 * `enabledApps`. The gates need it to switch off an auto-enabled app (Outlook, OneDrive, maps, ...), which leaving
 * it out of `enabledApps` does not do (core/integrations/userDisabledApps.mts). An empty list is stored as none.
 */

import { createRequire } from 'node:module';
import { disabledAppsKey, parseDisabledApps } from '../../../core/integrations/userDisabledApps.mts';

const nodeRequire = createRequire(import.meta.url);
const { z } = nodeRequire('../../../utils/zod.js') as typeof import('../../../utils/zod.js');

const DISABLED_APPS_TEXT = 'disabledApps is a list of app ids, or null for none.';

/** The schema field of POST /ai/user-settings. */
export const disabledAppsField = {
    disabledApps: z.array(z.string({ error: () => DISABLED_APPS_TEXT }).trim().min(1, DISABLED_APPS_TEXT).max(100, DISABLED_APPS_TEXT),
        { error: () => DISABLED_APPS_TEXT }).max(500, DISABLED_APPS_TEXT).nullable(),
};

/** The config key it is stored under. */
export const disabledAppsSettingKey = disabledAppsKey;

/** A stored value as a list of ids; null when there is none. */
export const disabledAppsOf = parseDisabledApps;

/** The value to store for a validated body value: null for an empty list. */
export function disabledAppsValue(value: string[] | null): string[] | null {
    return value?.length ? value : null;
}
