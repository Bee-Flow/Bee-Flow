/**
 * Which file of a chat an office_inspect / office_edit call means.
 *
 * A file reference is `{ name?, version? }`: a file of this conversation by
 * its name (the latest version when no version is given; version 1 is the
 * upload itself), or, with no name, the only such file there is, the file
 * selected in the panel this turn, or the only one that is not a picture. The files
 * are the conversation's own (core/documents/chatFiles.mts): uploads whose
 * original bytes were kept under the person's own storage prefix, and the
 * changed copies this chat stored (their cards carry `officeOf`). A file
 * without kept bytes, or with a key outside the person's prefix, is never
 * a candidate: collectChatFiles drops such keys before this module sees them.
 *
 * A file line: a copy saved under another name (office_edit saveAs) continues the line of the file
 * it was made from (`line`, the name of the line's first file). Versions are numbered over the whole
 * line, so the person's upload stays version 1 of it, and `{ name: <new name>, version: 1 }` finds it.
 */
import type { ChatFile } from './chatFiles.mts';
import { isFileKeyOf, newestLibraryVersion } from './libraryFileSource.mts';

export const OFFICE_INSPECT_TOOL_NAME = 'office_inspect';
export const OFFICE_EDIT_TOOL_NAME = 'office_edit';

/** office: a Word, Excel or PowerPoint package; pdf; image: a picture (metadata only). */
export type OfficeFileKind = 'office' | 'pdf' | 'image';

export interface ResolvedOfficeFile {
    name: string;
    version: number;
    storageKey: string;
    kind: OfficeFileKind;
    format?: string;
    packageHash?: string;
    derivedFrom?: { name: string; version: number };
    /** The name of the line this version belongs to, when it is not its own name. */
    line?: string;
}

const OFFICE_ENDINGS = [
    '.docx', '.docm', '.dotx', '.dotm', '.xlsx', '.xlsm', '.xltx', '.xltm',
    '.pptx', '.pptm', '.potx', '.potm', '.ppsx', '.ppsm',
];
const OFFICE_FORMATS = new Set(['docx', 'docm', 'xlsx', 'xlsm', 'pptx', 'pptm']);

const endsWithAny = (name: string, endings: readonly string[]): boolean => {
    const lower = name.toLowerCase();
    return endings.some((e) => lower.endsWith(e));
};

/**
 * Whether a file name (or a MIME type) is a Word, Excel or PowerPoint file or a PDF: what makes a
 * chat offer these tools. A picture alone does not (its metadata is readable once they are offered).
 */
export function isOfficeCandidateName(name: unknown, type?: unknown): boolean {
    const n = typeof name === 'string' ? name : '';
    const t = typeof type === 'string' ? type.toLowerCase() : '';
    if (endsWithAny(n, OFFICE_ENDINGS) || n.toLowerCase().endsWith('.pdf')) return true;
    return t.includes('openxmlformats') || t.includes('macroenabled') || t === 'application/pdf';
}

/** What kind of file a chat file is for these tools, or null when they cannot open it. */
export function officeKindOf(file: ChatFile, userId: string | null | undefined): OfficeFileKind | null {
    if (!isFileKeyOf(file.storageKey, userId)) return null;
    if (file.kind === 'image') return 'image';
    if (file.kind === 'pdf' || file.format === 'pdf') return 'pdf';
    if ((file.format && OFFICE_FORMATS.has(file.format)) || endsWithAny(file.name, OFFICE_ENDINGS)) return 'office';
    return null;
}

/** The files of a conversation these tools can open, oldest first; an upload is version 1. */
export function officeFilesOf(files: readonly ChatFile[], userId: string | null | undefined): ResolvedOfficeFile[] {
    const out: ResolvedOfficeFile[] = [];
    for (const file of files) {
        const kind = officeKindOf(file, userId);
        if (!kind) continue;
        const entry: ResolvedOfficeFile = { name: file.name, version: file.version ?? 1, storageKey: file.storageKey as string, kind };
        if (file.format) entry.format = file.format;
        if (file.packageHash) entry.packageHash = file.packageHash;
        if (file.derivedFrom) entry.derivedFrom = file.derivedFrom;
        if (file.line) entry.line = file.line;
        out.push(entry);
    }
    return out;
}

/** Each name once, as it was last written. */
function namesOf(files: readonly ResolvedOfficeFile[]): string[] {
    const seen = new Map<string, string>();
    for (const f of files) {
        // A Documents file goes by the name of its newest version: an older name of it is not another file.
        if (newestLibraryVersion(files, f).name.toLowerCase() !== f.name.toLowerCase()) continue;
        seen.delete(f.name.toLowerCase());
        seen.set(f.name.toLowerCase(), f.name);
    }
    return [...seen.values()];
}

/** The highest version a name has in this conversation (0 when it has none). */
export function latestVersionOf(files: readonly ResolvedOfficeFile[], name: string): number {
    const wanted = name.toLowerCase();
    return files.reduce((max, f) => (f.name.toLowerCase() === wanted && f.version > max ? f.version : max), 0);
}

/** The name of the line a version belongs to: the first file's name. */
export const lineOf = (file: Pick<ResolvedOfficeFile, 'name' | 'line'>): string => file.line || file.name;

const inLine = (file: ResolvedOfficeFile, line: string): boolean => lineOf(file).toLowerCase() === line.toLowerCase();

/** The highest version in a line (0 when it has none): a new version of the line takes the next number. */
export function latestVersionOfLine(files: readonly ResolvedOfficeFile[], line: string): number {
    return files.reduce((max, f) => (inLine(f, line) && f.version > max ? f.version : max), 0);
}

/** The line's newest version: its name is the name the line goes by now. */
export function newestOfLine(files: readonly ResolvedOfficeFile[], line: string): ResolvedOfficeFile | null {
    let newest: ResolvedOfficeFile | null = null;
    for (const f of files) if (inLine(f, line) && (!newest || f.version >= newest.version)) newest = f;
    return newest;
}

const listOf = (names: string[]): string => names.map((n) => `"${n}"`).join(', ');

function refOf(raw: unknown): { name?: string; version?: number } | { error: string } {
    if (raw === undefined || raw === null) return {};
    if (typeof raw === 'string') return raw.trim() ? { name: raw.trim() } : {};
    if (typeof raw !== 'object' || Array.isArray(raw)) return { error: 'Name the file as { "name": "<file name>" }.' };
    const r = raw as { name?: unknown; version?: unknown };
    const out: { name?: string; version?: number } = {};
    if (typeof r.name === 'string' && r.name.trim()) out.name = r.name.trim();
    if (r.version !== undefined && r.version !== null) {
        const v = Number(r.version);
        if (!Number.isSafeInteger(v) || v < 1) return { error: 'The version is a whole number from 1 up; 1 is the file as it was uploaded.' };
        out.version = v;
    }
    return out;
}

/**
 * The name a call without a name means: the only name, else the file the person selected this turn, else the only
 * Word, Excel, PowerPoint or PDF file (a picture beside it is named when it is meant); null when that is not clear.
 */
function unnamed(files: readonly ResolvedOfficeFile[], names: readonly string[], preferred: string | undefined): string | null {
    if (names.length === 1) return names[0] as string;
    const wanted = preferred?.toLowerCase();
    const chosen = wanted ? names.find((n) => n.toLowerCase() === wanted) : undefined;
    if (chosen) return chosen;
    const documents = names.filter((n) => files.some((f) => f.name === n && f.kind !== 'image'));
    return documents.length === 1 ? documents[0] as string : null;
}

function byName(files: readonly ResolvedOfficeFile[], name: string | undefined, preferred?: string): ResolvedOfficeFile[] | { error: string } {
    const names = namesOf(files);
    if (!name) {
        const meant = unnamed(files, names, preferred);
        if (meant) return files.filter((f) => f.name === meant);
        return { error: `Say which file: this conversation has ${listOf(names)}.` };
    }
    const wanted = name.toLowerCase();
    const matching = files.filter((f) => f.name.toLowerCase() === wanted);
    return matching.length ? matching : { error: `There is no file called "${name}" in this conversation that can be opened here. The files are: ${listOf(names)}.` };
}

/**
 * The file a reference means, or a plain sentence saying why there is none. `preferred` is the name of the file the
 * person selected in the panel this turn: a reference without a name means that file.
 */
export function resolveOfficeFile(raw: unknown, files: readonly ResolvedOfficeFile[], preferred?: string): { file: ResolvedOfficeFile } | { error: string } {
    const ref = refOf(raw);
    if ('error' in ref) return ref;
    if (files.length === 0) {
        return { error: 'There is no Word, Excel or PowerPoint file, PDF or picture in this conversation whose original was kept, so there is nothing to open. The person can attach the file to a message.' };
    }
    const matching = byName(files, ref.name, preferred);
    if ('error' in matching) return matching;
    const latest = matching[matching.length - 1] as ResolvedOfficeFile;
    // A Documents file is one file: its old name finds its newest version too.
    if (ref.version === undefined) return { file: newestLibraryVersion(files, latest) };
    // The name's own versions first, then the rest of its line (the upload a renamed copy came from).
    const line = files.filter((f) => inLine(f, lineOf(latest)));
    for (const pool of [matching, line]) {
        for (let i = pool.length - 1; i >= 0; i -= 1) {
            if ((pool[i] as ResolvedOfficeFile).version === ref.version) return { file: pool[i] as ResolvedOfficeFile };
        }
    }
    const versions = [...new Set([...matching, ...line].map((f) => f.version))].sort((a, b) => a - b).join(', ');
    return { error: `"${latest.name}" has no version ${ref.version}. Its versions are: ${versions}.` };
}
