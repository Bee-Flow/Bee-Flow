/**
 * Which file of a chat an office_inspect / office_edit call means.
 *
 * A file reference is `{ name?, version? }`: a file of this conversation by
 * its name (the latest version when no version is given; version 1 is the
 * upload itself), or, with no name, the only such file there is. The files
 * are the conversation's own (core/documents/chatFiles.mts): uploads whose
 * original bytes were kept under the person's own storage prefix, and the
 * changed copies this chat stored (their cards carry `officeOf`). A file
 * without kept bytes, or with a key outside the person's prefix, is never
 * a candidate: collectChatFiles drops such keys before this module sees them.
 */
import { isOwnKey, type ChatFile } from './chatFiles.mts';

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
    if (!isOwnKey(file.storageKey, userId)) return null;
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
        out.push(entry);
    }
    return out;
}

/** Each name once, as it was last written. */
function namesOf(files: readonly ResolvedOfficeFile[]): string[] {
    const seen = new Map<string, string>();
    for (const f of files) {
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

function byName(files: readonly ResolvedOfficeFile[], name: string | undefined): ResolvedOfficeFile[] | { error: string } {
    const names = namesOf(files);
    if (!name) {
        if (names.length === 1) return files.filter((f) => f.name === names[0]);
        return { error: `Say which file: this conversation has ${listOf(names)}.` };
    }
    const wanted = name.toLowerCase();
    const matching = files.filter((f) => f.name.toLowerCase() === wanted);
    return matching.length ? matching : { error: `There is no file called "${name}" in this conversation that can be opened here. The files are: ${listOf(names)}.` };
}

/** The file a reference means, or a plain sentence saying why there is none. */
export function resolveOfficeFile(raw: unknown, files: readonly ResolvedOfficeFile[]): { file: ResolvedOfficeFile } | { error: string } {
    const ref = refOf(raw);
    if ('error' in ref) return ref;
    if (files.length === 0) {
        return { error: 'There is no Word, Excel or PowerPoint file, PDF or picture in this conversation whose original was kept, so there is nothing to open. The person can attach the file to a message.' };
    }
    const matching = byName(files, ref.name);
    if ('error' in matching) return matching;
    const latest = matching[matching.length - 1] as ResolvedOfficeFile;
    if (ref.version === undefined) return { file: latest };
    for (let i = matching.length - 1; i >= 0; i -= 1) {
        if ((matching[i] as ResolvedOfficeFile).version === ref.version) return { file: matching[i] as ResolvedOfficeFile };
    }
    const versions = [...new Set(matching.map((f) => f.version))].sort((a, b) => a - b).join(', ');
    return { error: `"${latest.name}" has no version ${ref.version}. Its versions are: ${versions}.` };
}
