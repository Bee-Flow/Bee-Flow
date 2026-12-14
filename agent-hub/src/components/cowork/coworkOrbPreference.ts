/** How Bee looks is independent of the chosen workspace and of permissions to run tasks. */
import { createContext, useContext } from 'react';
import { orbSizeOf, useMyCoworkPolicy, type OrbSize } from '@/api/coworkPolicy';
import { useSavedCoworkView } from '@/api/queries/coworkView';

export function useCoworkDisplay(storageKey: string, claimIntro: boolean) {
    const { stored, save } = useSavedCoworkView(storageKey, claimIntro);
    const policy = useMyCoworkPolicy();
    const inherited = orbSizeOf(policy.data?.orbDefault) ?? 'auto';
    const value = stored.data?.orb ?? 'inherit';
    const loading = stored.isLoading || (value === 'inherit' && policy.isLoading);
    const size = value === 'inherit' ? inherited : value;
    return {
        stored,
        orb: {
            size, inherited, value, loading, readError: stored.error,
            defaultUnavailable: policy.isError || policy.data?.unreadable === true,
            retry: () => { void stored.refetch(); },
            set: save.mutate, saving: save.isPending, failed: save.isError, saved: save.isSuccess,
        },
    };
}

export const OrbPreferenceContext = createContext<ReturnType<typeof useCoworkDisplay>['orb'] | null>(null);

/** Wait for the personal choice before allocating a canvas, including on a new device. */
export function useOrbSize(): OrbSize {
    const pref = useContext(OrbPreferenceContext);
    return pref?.loading ? 'off' : pref?.size ?? 'auto';
}
