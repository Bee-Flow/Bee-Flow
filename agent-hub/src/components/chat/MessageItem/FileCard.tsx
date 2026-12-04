// The plain card of a file a tool built, and the parts a larger card (DeckSlidesCard) shares with it: the line
// under the name and the actions — open its copy in Documents, open it where it lives (Nextcloud Office), download
// it, or keep it in Documents (in the project, for a project chat).
import { resolveUrl } from './messageItemHelpers';
import { openLibraryDocument } from './openLibraryDocument';
import { chatFileDownloadPath } from './chatFileDownload';
import { downloadNameFor } from './fileCardGroups';
import { toast } from '@/components/shared/Toast';
import { cardVersion, isPreviewableName } from '../sideFile/fileVersions';
import { isShownCard, openFileBeside, useShownFile } from '../sideFile/sideFileEvents';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { PdfCheck } from './PdfCheckLine';
import FileVersionsBadge from '../sources/FileVersionsBadge';
import { FileKindMark, MiddleName, type FileKind } from '@/components/files/fileParts';
import { useSaveChatFile } from '@/components/files/useSaveChatFile';
import { useChatPlace, type ChatPlace } from '../chatPlaceContext';
import { FolderInput } from 'lucide-react';

export interface GeneratedFile {
    kind?: string;
    name?: string;
    url?: string;
    webUrl?: string;
    documentId?: string;
    builtVersion?: string;
    slideCount?: number;
    size?: number;
    path?: string;
    /**
     * A PDF (document_download format "pdf"): its pages, the file it was made from and the check against that file. The
     * pages are a count, or a list with a line per page (newer servers); fields a card does not know are left alone.
     */
    pages?: number | readonly unknown[];
    basedOn?: { name?: string };
    /** The check against the file it was made from; on a new version of a PDF whose pages were replaced, of those pages against the version before. */
    check?: PdfCheck;
    /** A changed copy of a file the person gave the chat: its version and what it was made from. */
    officeOf?: { name?: string; version?: number; derivedFrom?: { name?: string; version?: number }; storageKey?: string; changed?: unknown; library?: { documentId?: string } };
    /** The tool that made the card; `show_file` only opened a version beside the chat and draws no card. */
    source?: string;
}

/** A file's name on a card: it wraps to a second line before it is cut, so a narrow chat column still shows it. */
export const CARD_NAME = 'break-words line-clamp-2';

/** Every action on a file card (Open, Open in Nextcloud Office, Download): one quiet look, no colour. */
export const CARD_ACTION = 'px-2.5 py-1 rounded-lg text-xs font-medium border border-[var(--border-subtle)] hover:bg-[var(--bg-secondary)]';

export const fileSize = (n: number) => (Number(n) > 0 ? (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`) : '');

/** A deck, a Word document, an Excel workbook (create_spreadsheet), a PDF or any other file. */
export function fileKind(f: GeneratedFile): FileKind {
    if (f.kind === 'pdf') return 'pdf';
    if (f.kind === 'presentation' || /\.pptx$/i.test(f.name || '')) return 'presentation';
    if (f.kind === 'word' || /\.docx$/i.test(f.name || '')) return 'word';
    if (f.kind === 'spreadsheet' || /\.xlsx$/i.test(f.name || '')) return 'spreadsheet';
    return 'file';
}

/** The file a copy saved under another name was made from; null for a version of the file's own line. */
function copiedFrom(f: GeneratedFile): { name: string; version?: number } | null {
    const from = f.officeOf?.derivedFrom;
    return typeof f.officeOf?.version === 'number' && from?.name && from.name !== f.officeOf.name ? { name: from.name, version: from.version } : null;
}

/** "Made from report.xlsx (version 2)" for a copy saved under another name. */
function madeFromLabel(f: GeneratedFile, t: TranslateFn): string | null {
    const from = copiedFrom(f);
    return from ? t('office_files.made_from', 'Made from {name} (version {version})', { name: from.name, version: from.version ?? 1 }) : null;
}

/** The version a card shows as its badge: a version of the file's own line (a copy says where it came from instead). */
const badgeVersion = (f: GeneratedFile): number | null => (typeof f.officeOf?.version === 'number' && !copiedFrom(f) ? f.officeOf.version : null);

/** The line under the name: "3 changes in this answer · 9 slides · 2.6 MB · /Presentations" (the version is a badge). */
export function fileMeta(f: GeneratedFile, t: TranslateFn, changes = 1): string {
    return [
        madeFromLabel(f, t),
        changes > 1 ? t('chat_file_steps.changes_in_answer', '{count} changes in this answer', { count: changes }) : null,
        f.slideCount ? t('chat.files.slides', '{count} slides', { count: f.slideCount }) : null,
        fileSize(f.size as number) || null,
        f.path || null,
    ].filter(Boolean).join(' · ');
}

/** A version of a person's own file the panel beside the chat can show (a changed or restored copy). */
const besideName = (file: GeneratedFile): string | null => {
    const v = cardVersion(file);
    return v && isPreviewableName(v.name) ? v.name : null;
};

/** How many pages a PDF card says it has: a count, or a list of lines one per page; 0 when it says nothing usable. */
export const pageCountOf = (pages: GeneratedFile['pages']): number => (typeof pages === 'number' ? pages : Array.isArray(pages) ? pages.length : 0);

/** The version a card is of, or null when the file has no versions. */
const versionOfCard = (file: GeneratedFile): number | null => (typeof file.officeOf?.version === 'number' ? file.officeOf.version : null);

/** What a card's Open does: the version beside the chat, else the copy in Documents (its side panel); null when neither. */
export function cardOpener(file: GeneratedFile): { open: () => void; beside: string | null } | null {
    const beside = besideName(file);
    if (beside) return { beside, open: () => { openFileBeside({ name: beside, version: file.officeOf?.version ?? null }); } };
    const id = file.documentId;
    if (id) return { beside: null, open: () => openLibraryDocument(id) };
    return null;
}

const LIBRARY_FILE = '/api/studio-documents/';

/**
 * "Save to Documents" on a file of this chat (to the project, for a project chat): every version of its line is kept
 * in the library. A card of a file that is already in the library (its address is the library's) has none.
 */
function SaveToDocuments({ file }: { file: GeneratedFile }) {
    const place = useChatPlace();
    const name = file.officeOf?.name || file.name || '';
    if (!place || !name || !file.url || file.url.includes(LIBRARY_FILE)) return null;
    return <SaveButton name={name} place={place} />;
}

function SaveButton({ name, place }: { name: string; place: ChatPlace }) {
    const { t } = useTranslation();
    const save = useSaveChatFile();
    const label = place.projectId ? t('documents_overview.save_to_project', 'Save to the project') : t('documents_overview.save', 'Save to Documents');
    return (
        <button type="button" onClick={() => { void save({ conversationId: place.conversationId, name, projectId: place.projectId }); }} aria-label={`${label}: ${name}`} title={label}
            className="inline-flex size-7 items-center justify-center rounded-lg border border-[var(--border-subtle)] hover:bg-[var(--bg-secondary)]" data-testid="generated-file-save">
            <FolderInput aria-hidden="true" className="size-3.5" />
        </button>
    );
}

/** What confirms a download: the version and the file's name when the card is a version, else the name it is saved under. */
function downloadedWords(file: GeneratedFile, saveAs: string, t: ReturnType<typeof useTranslation>['t']): string {
    const version = versionOfCard(file);
    const name = file.officeOf?.name || file.name;
    if (version !== null && name) return t('chat_file_panel.downloading_version', 'Downloading version {version} of {name}', { version, name });
    return t('chat_file_steps.downloaded', 'Downloaded: {name}', { name: saveAs || t('chat.files.file', 'File') });
}

/** Open (its copy in Documents, or the file beside the chat), Open in Nextcloud Office, Download, Save to Documents: whichever the file has. */
export function FileActions({ file, newest = null }: { file: GeneratedFile; newest?: number | null }) {
    const { t } = useTranslation();
    // The person gets the file under its own name; an older version says which one it is.
    const saveAs = downloadNameFor(file.name || '', versionOfCard(file), newest, (version) => t('chat_file_steps.version_suffix', 'version {version}', { version }));
    const url = resolveUrl(chatFileDownloadPath(file, saveAs || undefined));
    const opener = cardOpener(file);
    return (
        <div className="flex items-center gap-1.5 shrink-0">
            {/* A version of a file line (a changed copy, a restored one, a file the chat built) opens in the panel beside
                the chat, also when a copy of it is in Documents. */}
            {opener?.beside && (
                <button type="button" onClick={opener.open}
                    aria-label={t('chat_file_viewer.open_named', 'Open: {name}', { name: opener.beside })}
                    className={CARD_ACTION} data-testid="generated-file-open-beside">
                    {t('chat_file_viewer.open', 'Open')}
                </button>
            )}
            {opener && !opener.beside && (
                <button type="button" onClick={opener.open} aria-label={t('chat_file_viewer.open_named', 'Open: {name}', { name: file.name || t('chat.files.file', 'File') })}
                    className={CARD_ACTION} data-testid="generated-file-open">
                    {t('chat.files.open', 'Open')}
                </button>
            )}
            {file.webUrl && (
                <a href={file.webUrl} target="_blank" rel="noopener noreferrer" className={CARD_ACTION}>
                    {t('chat.files.open_nextcloud', 'Open in Nextcloud Office')}
                </a>
            )}
            {url && (
                <a href={url} download={saveAs || true} onClick={() => toast.success(downloadedWords(file, saveAs, t))}
                    className={CARD_ACTION}>
                    {t('chat.download', 'Download')}
                </a>
            )}
            <SaveToDocuments file={file} />
        </div>
    );
}

/** Under the name: the version as a badge, then what else there is to say (the name is never cut for it). */
export function FileMetaLine({ file, meta }: { file: GeneratedFile; meta: string }) {
    const { t } = useTranslation();
    const version = badgeVersion(file);
    if (version === null && !meta) return null;
    return (
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
            {version !== null && (
                <span className="shrink-0 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-1.5 leading-4" data-testid="file-version-badge">
                    {t('chat_file_viewer.version', 'Version {version}', { version })}
                </span>
            )}
            {version !== null && <FileVersionsBadge name={file.officeOf?.name || file.name} version={version} documentId={file.officeOf?.library?.documentId} />}
            {meta && <span className="min-w-0 truncate">{meta}</span>}
        </div>
    );
}

/** An older version of a file the chat has a newer one of: one quiet line that opens that version beside the chat. */
function OlderVersionLine({ name, version }: { name: string; version: number }) {
    const { t } = useTranslation();
    return (
        <button type="button" onClick={() => openFileBeside({ name, version })} data-testid="generated-file-older"
            aria-label={t('chat_file_steps.open_version', 'Open version {version} of {name} beside the chat', { version, name })}
            className="flex max-w-md items-center gap-1.5 rounded-md px-1 py-0.5 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-primary)]">
            <span className="shrink-0">{t('chat_file_viewer.version', 'Version {version}', { version })}</span>
            <span className="min-w-0 truncate">{name}</span>
        </button>
    );
}

/**
 * The plain card: an icon, the name and what it is, and the actions. `changes`: how many versions of the file this
 * answer made (the card is the last one). `newest`: the newest version of the file in the whole chat.
 */
export function FileCardRow({ file, changes = 1, newest = null }: { file: GeneratedFile; changes?: number; newest?: number | null }) {
    const { t } = useTranslation();
    const kind = fileKind(file);
    const meta = fileMeta(file, t, changes);
    // While the panel beside the chat shows this file, the newest card only says so; an older card keeps its actions.
    const shownFile = useShownFile();
    const beside = besideName(file);
    const version = versionOfCard(file);
    const isNewest = newest === null || version === null || version >= newest;
    // An older version is quiet: the newest card carries the buttons.
    if (!isNewest && beside && version !== null) return <OlderVersionLine name={beside} version={version} />;
    const shown = isShownCard(shownFile, beside, version);
    return (
        <div className="flex items-center gap-3 px-3 py-2.5 rounded-xl border border-[var(--border-subtle)] max-w-md bg-[var(--bg-tertiary)]">
            <FileKindMark kind={kind} />
            <div className="min-w-0 flex-1">
                {/* One line, cut in the middle, so the end and the extension stay in sight in any width. */}
                <div className="text-sm font-medium" title={file.name}><MiddleName name={file.name || t('chat.files.file', 'File')} /></div>
                <FileMetaLine file={file} meta={meta} />
            </div>
            {shown
                ? <span className="shrink-0 text-xs text-[var(--text-secondary)]" data-testid="generated-file-shown">{t('chat_file_steps.shown_right', 'Open on the right')}</span>
                : <FileActions file={file} newest={newest} />}
        </div>
    );
}
