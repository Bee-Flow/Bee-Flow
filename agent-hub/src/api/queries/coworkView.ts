// The Cowork view a person chose after the introduction (`coworkView` of
// /ai/user-settings). It lives on the server, so the introduction plays once per
// person, on every device, not once per browser.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiJson, apiRequest } from '../typedRequest';
import { orbSizeOf, type OrbSize } from '../coworkPolicy';

export type SavedCoworkView = 'orb' | 'advanced';
export type OrbPreference = 'inherit' | OrbSize;
interface Preferences { view: SavedCoworkView | 'intro'; orb: OrbPreference }
const VIEWS: readonly SavedCoworkView[] = ['orb', 'advanced'];
// "Chat only" is no view any more: whoever stored it talks to Bee.
const viewOf = (value: unknown): SavedCoworkView | null => (value === 'chat' ? 'orb' : VIEWS.find((view) => view === value) ?? null);

/** Stores the view; a failed save keeps the local choice and is retried with the next one. */
export function saveCoworkView(view: SavedCoworkView): Promise<unknown> {
    return apiRequest('POST /ai/user-settings', { body: { coworkView: view } }).catch(() => null);
}

/**
 * The stored view, or `intro` when this person has none yet. Reading `intro`
 * also claims it: the default view is stored at once, so a reload halfway
 * through, or a second device, does not start the introduction again. When the
 * server cannot be asked the introduction plays without being claimed.
 */
export function useSavedCoworkView(key: string, claimIntro: boolean) {
    const client = useQueryClient();
    const queryKey = ['user-settings', 'cowork-view', key];
    const stored = useQuery<Preferences, Error>({
        queryKey,
        enabled: !!key,
        staleTime: claimIntro ? Infinity : 60_000,
        retry: false,
        queryFn: async () => {
            const data = await apiJson<'GET /ai/user-settings', { coworkView?: unknown; coworkOrb?: unknown }>('GET /ai/user-settings');
            const view = viewOf(data.coworkView);
            if (!view && claimIntro) await saveCoworkView('orb');
            return { view: view ?? 'intro', orb: orbSizeOf(data.coworkOrb) ?? 'inherit' };
        },
    });
    const save = useMutation<void, Error, OrbPreference>({
        mutationFn: async coworkOrb => {
            const result = await apiJson<'POST /ai/user-settings', { success?: boolean }>('POST /ai/user-settings', { body: { coworkOrb } });
            if (!result?.success) throw new Error();
        },
        onSuccess: async (_result, orb) => {
            await client.cancelQueries({ queryKey });
            client.setQueryData<Preferences>(queryKey, before => before ? { ...before, orb } : before);
        },
    });
    return { stored, save };
}
