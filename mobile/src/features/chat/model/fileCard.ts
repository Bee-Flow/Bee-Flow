/**
 * What a chat file card says and where its Download goes: the version, the file
 * it was made from, the name an older version is saved under, and the route that
 * serves the file as it stands now. Ports of the web's MessageItem/FileCard.tsx,
 * fileCardGroups.ts and chatFileDownload.ts.
 */

import { storageKeyOfUrl } from './fileVersions';
import type { GeneratedFile } from './types';

type Say = (key: string, fallback: string, params?: Record<string, string | number>) => string;

const STORED_FILE = '/api/storage/file/';

/** The file a copy saved under another name was made from; null for a version of the file's own line. */
function copiedFrom(f: GeneratedFile): { name: string; version?: number } | null {
    const from = f.officeOf?.derivedFrom;
    return typeof f.officeOf?.version === 'number' && from?.name && from.name !== f.officeOf.name ? { name: from.name, version: from.version } : null;
}

/** "Made from report.xlsx (version 2)" for a copy saved under another name. */
export function madeFromLabel(f: GeneratedFile, t: Say): string | null {
    const from = copiedFrom(f);
    return from ? t('office_files.made_from', 'Made from {name} (version {version})', { name: from.name, version: from.version ?? 1 }) : null;
}

/** The version a card shows as its badge: a version of the file's own line (a copy says where it came from instead). */
export const badgeVersion = (f: GeneratedFile): number | null => (typeof f.officeOf?.version === 'number' && !copiedFrom(f) ? f.officeOf.version : null);

/** "Version 2": the badge text. */
export const versionLabel = (version: number, t: Say): string => t('chat_file_viewer.version', 'Version {version}', { version });

/** A download name that says which version it is when it is not the newest: "Letter (version 2).docx". */
export function downloadNameFor(name: string, version: number | null, newest: number | null, suffix: (version: number) => string): string {
    if (version === null || newest === null || version >= newest) return name;
    const dot = name.lastIndexOf('.');
    const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
    return `${stem} (${suffix(version)})${ext}`;
}

/**
 * The path (starting with /api/) a card's Download asks for, or undefined when the card has no file. A file with a
 * copy in Documents asks the document's own route, which answers the file as it stands now (or as built while the
 * document is unchanged); the server falls back to the stored file when the copy is gone.
 */
export function chatFileDownloadPath(file: Pick<GeneratedFile, 'url' | 'name' | 'documentId' | 'builtVersion'>, saveAs?: string): string | undefined {
    if (!file.url) return undefined;
    const stored = file.documentId ? storageKeyOfUrl(file.url) : '';
    if (!stored) return saveAs && file.url.startsWith(STORED_FILE) && !file.url.includes('?') ? `${file.url}?${new URLSearchParams({ name: saveAs }).toString()}` : file.url;
    const query = new URLSearchParams({ file: stored });
    if (saveAs || file.name) query.set('name', saveAs || (file.name as string));
    if (file.builtVersion) query.set('built', file.builtVersion);
    return `/api/studio-documents/${encodeURIComponent(file.documentId as string)}/chat-file?${query.toString()}`;
}
