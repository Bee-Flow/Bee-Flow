import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { readMenuSettings, saveMenuLayout } from '@/api/menuPins';
import scopedStorage from '@/utils/scopedStorage';
import { EMPTY_LAYOUT, layoutFromPins, layoutOf, withShortItemLabels, type MenuLayout } from './menuLayout';

/** This browser's copy, for the first paint. */
const MIRROR = 'sidebar_menu_layout';
/** The copy of the older form (only places): what someone kept before the menu could be arranged. */
const OLD_MIRROR = 'sidebar_more_pins';
const KEY = ['user-settings', 'menu-layout'] as const;

function readMirror(): MenuLayout {
    try {
        const kept = layoutOf(JSON.parse(scopedStorage.getItem(MIRROR) ?? 'null'));
        if (kept) return kept;
        return layoutFromPins(JSON.parse(scopedStorage.getItem(OLD_MIRROR) ?? '[]'));
    } catch {
        return EMPTY_LAYOUT;
    }
}

const writeMirror = (layout: MenuLayout) => scopedStorage.setItem(MIRROR, JSON.stringify(layout));

/** The server's menu (this browser's copy kept in step), or the copy when the server cannot answer. */
async function readLayout(): Promise<MenuLayout> {
    const stored = await readMenuSettings();
    if (stored === null) return readMirror();
    const layout = layoutOf(stored.layout) ?? (stored.pins ? layoutFromPins(stored.pins) : readMirror());
    writeMirror(layout);
    return layout;
}

/**
 * A person's own menu. Theirs on every device: the server holds it, this browser a copy for the first paint. A
 * server that cannot answer leaves the copy as it is. Someone who never arranged anything starts from the places
 * they kept before (`menuPins`).
 */
export function useMenuLayout(): { layout: MenuLayout; change: (next: (now: MenuLayout) => MenuLayout) => void } {
    const qc = useQueryClient();
    // One copy for every reader: the menu, the dialog and the overview page change together.
    const { data } = useQuery<MenuLayout>({
        queryKey: KEY,
        placeholderData: readMirror,
        staleTime: Infinity,
        retry: false,
        queryFn: readLayout,
    });
    const change = useCallback((next: (now: MenuLayout) => MenuLayout) => {
        const apply = (now: MenuLayout) => {
            const changed = next(now);
            if (changed === now) return;
            const after = withShortItemLabels(changed);
            writeMirror(after);
            qc.setQueryData(KEY, after);
            void saveMenuLayout(after);
        };
        const known = qc.getQueryData<MenuLayout>(KEY);
        if (known !== undefined) {
            // A read still on its way would put the old menu back.
            void qc.cancelQueries({ queryKey: KEY });
            apply(known);
            return;
        }
        // The first read has not answered: what is drawn is only this browser's copy, maybe empty or old. The change
        // waits for the server's menu (joining the read on its way) and changes that, so a menu arranged on another
        // device is not overwritten. Changes made meanwhile follow in order, each on the one before it.
        void qc.fetchQuery({ queryKey: KEY, queryFn: readLayout, staleTime: Infinity })
            .catch(() => undefined)
            .then(() => apply(qc.getQueryData<MenuLayout>(KEY) ?? readMirror()));
    }, [qc]);
    return { layout: data ?? EMPTY_LAYOUT, change };
}
