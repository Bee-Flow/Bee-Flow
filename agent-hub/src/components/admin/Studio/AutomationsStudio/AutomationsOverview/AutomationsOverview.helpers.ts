import scopedStorage from '@/utils/scopedStorage';
import { logger } from '@/utils/logger';

export const VIEW_KEY = 'automationsOverviewView';

export const SORT_KEY = 'automationsOverviewSort';

export const REVERSE_KEY = 'automationsOverviewReverse';

export const FOLDER_GROUP_KEY = 'automationsCardsByFolder';

export const GROUP_KEY = 'automationsOverviewGroup';

// The column every view shares on a wide screen: the toolbar, the table, the
// cards and the board stay in one centred column instead of spreading a
// three-row library across an ultrawide monitor.
export const COLUMN = 'mx-auto w-full max-w-[110rem]';

export function readStored(key: string, allowed: readonly string[], fallback: string) {
    let v: string | null = null;
    try { v = scopedStorage.getItem(key); } catch (err) { logger.debug('storage best-effort', err); }
    return v !== null && allowed.includes(v) ? v : fallback;
}

export function store(key: string, value: string) {
    try { scopedStorage.setItem(key, value); } catch (err) { logger.debug('storage best-effort', err); }
}

// The smallest table places status and run history below the title. As more
// space becomes available, header and cells gain columns at the same time.
export const LIST_GRID = 'grid grid-cols-[auto_minmax(0,1fr)_36px] '
    + '@[38rem]/overview:grid-cols-[minmax(0,1fr)_6rem_13rem_36px] '
    + '@[54rem]/overview:grid-cols-[minmax(0,1fr)_minmax(9rem,12rem)_6rem_13rem_36px] '
    + '@[68rem]/overview:grid-cols-[minmax(0,1fr)_minmax(9rem,12rem)_6rem_13rem_10rem_36px] '
    + '@[84rem]/overview:grid-cols-[minmax(0,1fr)_minmax(9rem,14rem)_6rem_14rem_10rem_8rem_36px]';

export const WITH_TRIGGER = 'hidden @[54rem]/overview:block';
export const WITH_NEXT_RUN = 'hidden @[68rem]/overview:block';
export const WITH_UPDATED = 'hidden @[84rem]/overview:block';

// Which sort a column header stands for; a header without one is not sortable.
export const COL_SORT: Record<string, string> = { name: 'name', status: 'status', lastRun: 'lastRun', nextRun: 'nextRun', updated: 'updated' };

// Ascending reads naturally for a name and for "what runs next"; the other
// sorts are newest-first.
export const ASC_SORTS = new Set(['name', 'nextRun']);
