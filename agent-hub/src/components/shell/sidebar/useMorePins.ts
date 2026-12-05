import { useCallback, useMemo } from 'react';
import type { PinnableId } from '@/authedApp/morePlaces';
import { TOP, hasLeaf, keptPlaceIds, leafKey, withLeaf, withoutLeaf } from './menuLayout';
import { useMenuLayout } from './useMenuLayout';

/**
 * The places of More this person keeps in their menu, wherever they put them (sidebar/menuLayout), and the pin that
 * keeps one or takes it out. A place kept with its pin goes directly in the menu.
 */
export function useMorePins(): { pins: PinnableId[]; toggle: (id: PinnableId) => void } {
    const { layout, change } = useMenuLayout();
    const pins = useMemo(() => keptPlaceIds(layout), [layout]);
    const toggle = useCallback((id: PinnableId) => {
        const leaf = { kind: 'place' as const, id };
        change((now) => (hasLeaf(now, leafKey(leaf)) ? withoutLeaf(now, leafKey(leaf)) : withLeaf(now, leaf, TOP)));
    }, [change]);
    return { pins, toggle };
}
