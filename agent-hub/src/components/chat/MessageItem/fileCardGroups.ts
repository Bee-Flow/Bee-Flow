/**
 * The file cards of one answer: one card per file, the newest version made in that answer. A file the AI changed
 * several times in a turn leaves a card per change in the message; the person wants the file once, as it ended up,
 * and the number of changes that went into it says why the version jumped (3 → 5).
 */
import { isShowFileCard } from '@/hooks/useChatEngine/sse/showFile';
import { fileVersionsOf } from '../sideFile/fileVersions';
import type { GeneratedFile } from './FileCard';

export interface FileCardGroup {
    /** The card to show: the newest version made in this answer. */
    file: GeneratedFile;
    /** How many versions of the file this answer made (1: nothing to explain). */
    versions: number;
}

/** What names a file across its cards: its copy in Documents, else its name. */
const identityOf = (f: GeneratedFile): string => (f.documentId ? `doc:${f.documentId}` : `name:${(f.officeOf?.name || f.name || '').toLowerCase()}`);

const versionOf = (f: GeneratedFile): number => (typeof f.officeOf?.version === 'number' ? f.officeOf.version : -1);

/** A card with nothing on it but a name: nothing to open, download or count. */
const bare = (f: GeneratedFile): boolean => !f.url && !f.documentId && !f.webUrl && typeof f.officeOf?.version !== 'number';

const namesOf = (f: GeneratedFile): string[] => [f.name, f.officeOf?.name].filter((n): n is string => !!n).map((n) => n.toLowerCase());

/** A bare card of a file that has a real card in the same answer is that file once more: it is left out. */
function withoutBareTwins(groups: FileCardGroup[]): FileCardGroup[] {
    const real = new Set(groups.filter((g) => !bare(g.file)).flatMap((g) => namesOf(g.file)));
    return groups.filter((g) => !bare(g.file) || !namesOf(g.file).some((n) => real.has(n)));
}

/** The cards grouped by file, in the order each file first appears, each showing its newest card; a show_file card is none. */
export function groupFileCards(files: readonly GeneratedFile[]): FileCardGroup[] {
    return withoutBareTwins(groupedCards(files));
}

function groupedCards(files: readonly GeneratedFile[]): FileCardGroup[] {
    const groups = new Map<string, { file: GeneratedFile; seen: Set<number> }>();
    for (const f of files) {
        if (!f || isShowFileCard(f)) continue;
        const key = identityOf(f);
        const group = groups.get(key);
        if (!group) { groups.set(key, { file: f, seen: new Set([versionOf(f)]) }); continue; }
        group.seen.add(versionOf(f));
        // The later card wins, unless it is an older version than the one held (a restored copy keeps its own number).
        if (versionOf(f) >= versionOf(group.file)) group.file = f;
    }
    // Only version numbers count: a file changed several times in one turn may come as one version sent again with
    // more changes in it, and a card without a version (or with fields this card does not know) is one file.
    return [...groups.values()].map(({ file, seen }) => ({ file, versions: Math.max([...seen].filter((v) => v >= 0).length, 1) }));
}

/** The newest version of a card's file in the whole conversation, or null when the card carries no version. */
export function newestVersionOf(file: GeneratedFile, messages: readonly unknown[] | undefined): number | null {
    const name = file.officeOf?.name || file.name;
    if (!name || typeof file.officeOf?.version !== 'number' || !messages?.length) return null;
    const all = fileVersionsOf(messages, name);
    return all.length ? all[all.length - 1].version : null;
}

/** A download name that says which version it is when it is not the newest: "Letter (version 2).docx". */
export function downloadNameFor(name: string, version: number | null, newest: number | null, suffix: (version: number) => string): string {
    if (version === null || newest === null || version >= newest) return name;
    const dot = name.lastIndexOf('.');
    const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
    return `${stem} (${suffix(version)})${ext}`;
}
