/**
 * The composer's two server reads: the Privacy Shield's status (its claim)
 * and the flags that gate the media generators. Both are advisory — a
 * failure says nothing rather than something wrong — so neither retries.
 */

import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { fetchComposerFlags, fetchShieldStatus } from '../api/composerStatus';
import { composerKeys } from '../api/keys';
import { browseGateFor, mediaGatesFor, type MediaKind } from '../model/mediaCatalog';
import { shieldLine, type ShieldWords } from '../model/shieldLine';

/** The server polls its detector; a minute is fresh enough for a claim. */
const SHIELD_STALE_MS = 60_000;

export function useShieldLine(): ShieldWords | null {
    const query = useQuery({
        queryKey: composerKeys.shield,
        queryFn: ({ signal }) => fetchShieldStatus(signal),
        staleTime: SHIELD_STALE_MS,
        retry: false,
    });
    return shieldLine(query.data);
}

function useComposerFlags() {
    return useQuery({
        queryKey: composerKeys.flags,
        queryFn: ({ signal }) => fetchComposerFlags(signal),
        staleTime: 5 * 60_000,
        retry: false,
    }).data;
}

/** Which generators this person may use here: the org allows it and what it needs is configured. */
export function useMediaGates(): Readonly<Record<MediaKind, boolean>> {
    const flags = useComposerFlags();
    return useMemo(() => mediaGatesFor(flags), [flags]);
}

/** Whether Bee may open websites in a browser: one is set up and the organisation allows it. */
export function useBrowseGate(): boolean {
    const flags = useComposerFlags();
    return browseGateFor(flags);
}
