/**
 * Which documents a folder of the Library shows, and how many each folder
 * holds: the port of folderView in the web's projects/workspace/content/
 * useDocumentFolderView.ts, pinned by library.lockstep.test.ts. A placement
 * in a folder that is gone counts nowhere, and an open folder that is gone
 * shows everything again.
 */

import type { DocumentFolder } from './types';

export function folderView<T extends { id: string }>(items: T[], placements: Record<string, string>, folders: DocumentFolder[], current: string | null) {
    const known = new Set(folders.map((f) => f.id));
    const counts: Record<string, number> = {};
    for (const item of items) {
        const f = placements[item.id];
        if (f && known.has(f)) counts[f] = (counts[f] || 0) + 1;
    }
    const shown = current && known.has(current) ? items.filter((item) => placements[item.id] === current) : items;
    return { shown, counts, current: current && known.has(current) ? current : null };
}

/** Words in the name, case ignored; no words match everything. */
export function nameMatches(name: string, search: string): boolean {
    const needle = search.trim().toLocaleLowerCase();
    return !needle || name.toLocaleLowerCase().includes(needle);
}

/** A folder's name as the server takes it: 1 to 120 characters, trimmed. */
export const FOLDER_NAME_MAX = 120;

export function folderNameValid(name: string): boolean {
    const trimmed = name.trim();
    return trimmed.length > 0 && trimmed.length <= FOLDER_NAME_MAX;
}
