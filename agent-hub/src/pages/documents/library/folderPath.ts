import type { Folder } from '../documentQueries';

/** A folder by its path, so two folders of one name in different places differ. */
export function folderPath(folder: Folder, folders: Folder[]): string {
    const names = [folder.name];
    const seen = new Set([folder.id]);
    let parent = folders.find((x) => x.id === folder.parentId);
    while (parent && !seen.has(parent.id)) {
        names.unshift(parent.name);
        seen.add(parent.id);
        const next = parent.parentId;
        parent = folders.find((x) => x.id === next);
    }
    return names.join(' / ');
}

/** The folders as choices of a select, by path. */
export function folderOptions(folders: Folder[]): Array<{ id: string; label: string }> {
    return folders.map((f) => ({ id: f.id, label: folderPath(f, folders) })).sort((a, b) => a.label.localeCompare(b.label));
}
