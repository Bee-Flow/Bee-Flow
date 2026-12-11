/**
 * What features keep on this phone for the signed-in account: a queue of
 * recordings that exist nowhere else yet, the terms someone searched for.
 *
 * Signing out and switching to another server clear all of it, together with
 * the session's cached files (AuthProvider calls clearAccountData and
 * switchServer). Core may not import features, so each feature hands in how
 * its data goes, through registerAccountData, from the app's root layout.
 * What a feature stores is also keyed to its account and server (accountScope),
 * so another account signed in on the same phone never reads it either.
 */

import { getServerUrl, setServerUrl } from '@/core/api/server';
import { clearSessionCache } from '@/core/api/sessionCache';

export type AccountDataCleaner = () => Promise<void> | void;

const cleaners = new Map<string, AccountDataCleaner>();

/** Register (or replace) how the data named `name` is cleared. */
export function registerAccountData(name: string, clean: AccountDataCleaner): void {
    cleaners.set(name, clean);
}

/** Clear the session's files and every registered kind of account data. Never throws: a sign-out must not fail on one of them. */
export async function clearAccountData(): Promise<void> {
    clearSessionCache();
    for (const clean of cleaners.values()) {
        try {
            await clean();
        } catch {
            // The others still run; what this one keeps stays keyed to its account.
        }
    }
}

/**
 * Switch to `url` (null: forget the server). Moving away from the server the
 * phone was on clears the account data first; choosing the same one again
 * keeps it.
 */
export async function switchServer(url: string | null): Promise<void> {
    const current = getServerUrl();
    if (current && current !== url) await clearAccountData();
    await setServerUrl(url);
}

/** The account on its server, as a storage owner; null when either is unknown. */
export function accountScope(userId: string | null | undefined, serverUrl: string | null | undefined): string | null {
    return userId && serverUrl ? `${serverUrl}|${userId}` : null;
}

/** FOR TESTS: forget every registration. */
export function resetAccountDataForTests(): void {
    cleaners.clear();
}
