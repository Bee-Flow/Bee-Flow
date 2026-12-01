import { useState, useRef, useCallback } from 'react';
import { SECTION_TTL_MS } from './sidebarTokens';
import { useStudioCounts } from '@/hooks/useStudioCounts';
import { useRuntimeStudioApps } from '@/moduleRuntime/registry';
import { API_BASE } from '@/utils/helpers';
import { rankStudioItems } from '@/utils/studioRecents';
import { STUDIO_RECENT_SOURCES, normaliseRecentItems } from '@/utils/studioRecentSources';
import type { RecentItem } from '@/utils/studioRecentSources.types';
import { logger } from '@/utils/logger';
import { request, RefusedError } from '@/api/mutate';

export type { RecentItem };

/* Per-section recent items and the per-section counts of Studio's own rail.

   `countsEnabled` — whether this user gets Studio at all. The counts poll is
   the one eager fetch in here; a member with no Studio must not pay for it. */
export function useStudioSectionData({ countsEnabled = false }: { countsEnabled?: boolean } = {}) {
    // Runtime (remotely-installed) modules contribute extra Studio sections;
    // they join the group after the built-ins, exactly like the old tab bar.
    const runtimeStudioApps = useRuntimeStudioApps();

    // The rail's numbers: one gate-aware aggregate, absent until known.
    const { counts: studioCounts, makers: studioMakers } = useStudioCounts({ enabled: !!countsEnabled });

    /* ─── Recent items per Studio section ───
       Eight sections, so NOT eight eager loaders: a section is fetched the
       first time someone opens its sub-panel, and never again until they come
       back from Studio (where the editing happens).

       `sectionItems` holds normalised `{ id, name, description, updatedAt }[]`
       per section. A section advertises its panel only once it HAS items, so
       there is no loading state to render: nothing is promised before there is
       something to show.

       Freshness is a short TTL rather than a load-once claim plus invalidation
       rules. Renaming an agent, creating an automation and deleting a page all make
       a cached list wrong, and they all happen WHILE you are in Studio — the
       one place you never navigate away from before reaching for this menu. A
       hover is a deliberate act, so re-reading a list a minute old is cheap and
       always right, where "when did this go stale" would be a guess. */
    const [sectionItems, setSectionItems] = useState<Record<string, RecentItem[]>>({});
    const sectionFetchedAtRef = useRef<Record<string, number>>({});
    const sectionInFlightRef = useRef(new Set<string>());
    const loadSectionItems = useCallback(async (sectionId: string) => {
        const source = STUDIO_RECENT_SOURCES[sectionId as keyof typeof STUDIO_RECENT_SOURCES];
        if (!source?.url) return;
        // In-flight guard: crossing a row fires mouseenter more than once, and
        // React StrictMode doubles effects — neither should double the request.
        if (sectionInFlightRef.current.has(sectionId)) return;
        const fetchedAt = sectionFetchedAtRef.current[sectionId] || 0;
        if (Date.now() - fetchedAt < SECTION_TTL_MS) return;
        sectionInFlightRef.current.add(sectionId);
        try {
            let res: Response;
            try {
                res = await request(`${API_BASE}${source.url}`);
            } catch (err) {
                if (!(err instanceof RefusedError)) throw err;
                return;
            }
            const items = normaliseRecentItems(sectionId, await res.json());
            setSectionItems((prev: Record<string, RecentItem[]>) => ({ ...prev, [sectionId]: items }));
            // Stamped AFTER the load succeeds, never before: a section that
            // 403s or times out stays retryable on the very next hover instead
            // of going quiet for a minute.
            sectionFetchedAtRef.current[sectionId] = Date.now();
        } catch (err) { logger.debug('A section whose list is unreachable simply offers no shortcuts; its row still opens the section itself.', err); } finally {
            sectionInFlightRef.current.delete(sectionId);
        }
    }, []);

    /** The five rows to offer for a section — yours first, then most recent. */
    const recentItemsFor = useCallback(
        (sectionId: string) => rankStudioItems(sectionItems[sectionId] || [], sectionId, 5),
        [sectionItems],
    );

    return {
        runtimeStudioApps,
        loadSectionItems, recentItemsFor,
        studioCounts, studioMakers,
    };
}
