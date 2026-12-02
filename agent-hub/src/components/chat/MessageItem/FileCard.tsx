// The plain card of a file a tool built, and the parts a larger card (DeckSlidesCard) shares with it: the line
// under the name and the actions — open its copy in Documents, open it where it lives (Nextcloud Office), or
// download it.
import { resolveUrl } from './messageItemHelpers';
import { openLibraryDocument } from './openLibraryDocument';
import { chatFileDownloadPath } from './chatFileDownload';
import { cardVersion, isPreviewableName } from '../sideFile/fileVersions';
import { openFileBeside, useShownFile } from '../sideFile/sideFileEvents';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { PdfCheck } from './PdfCheckLine';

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
    /** A PDF (document_download format "pdf"): its pages, the file it was made from and the check against that file. */
    pages?: number;
    basedOn?: { name?: string };
    check?: PdfCheck;
    /** A changed copy of a file the person gave the chat: its version and what it was made from. */
    officeOf?: { name?: string; version?: number; derivedFrom?: { name?: string; version?: number }; storageKey?: string; changed?: unknown };
}

export const fileSize = (n: number) => (Number(n) > 0 ? (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`) : '');

/** A deck, a Word document, an Excel workbook (create_spreadsheet), a PDF or any other file. */
export function fileKind(f: GeneratedFile) {
    if (f.kind === 'pdf') return 'pdf';
    if (f.kind === 'presentation' || /\.pptx$/i.test(f.name || '')) return 'presentation';
    if (f.kind === 'word' || /\.docx$/i.test(f.name || '')) return 'word';
    if (f.kind === 'spreadsheet' || /\.xlsx$/i.test(f.name || '')) return 'spreadsheet';
    return 'file';
}
const FILE_KIND_ICON = { presentation: '📊', word: '📝', spreadsheet: '📗', pdf: '📕', file: '📄' };

/** "Version 2 of report.xlsx", or "Made from report.xlsx (version 2)" for a copy saved under another name. */
function versionLabel(f: GeneratedFile, t: TranslateFn): string | null {
    const of = f.officeOf;
    if (!of || typeof of.version !== 'number') return null;
    const from = of.derivedFrom;
    if (from?.name && from.name !== of.name) {
        return t('office_files.made_from', 'Made from {name} (version {version})', { name: from.name, version: from.version ?? 1 });
    }
    return t('office_files.version_of', 'Version {version} of {name}', { version: of.version, name: of.name || f.name || '' });
}

/** The line under the name: "Version 2 of report.xlsx · 9 slides · 2.6 MB · /Presentations". */
export function fileMeta(f: GeneratedFile, t: TranslateFn): string {
    return [
        versionLabel(f, t),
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

/** Open (its copy in Documents, or the file beside the chat), Open in Nextcloud Office, Download: whichever the file has. */
export function FileActions({ file }: { file: GeneratedFile }) {
    const { t } = useTranslation();
    const url = resolveUrl(chatFileDownloadPath(file));
    const beside = besideName(file);
    return (
        <div className="flex items-center gap-1.5 shrink-0">
            {beside && !file.documentId && (
                <button type="button" onClick={() => openFileBeside({ name: beside, version: file.officeOf?.version ?? null })}
                    aria-label={t('chat_file_viewer.open_label', 'Open {name} beside the chat', { name: beside })}
                    className="px-2.5 py-1 rounded-lg text-xs font-medium text-white [background:var(--accent-primary,#123a5e)]" data-testid="generated-file-open-beside">
                    {t('chat_file_viewer.open', 'Open')}
                </button>
            )}
            {file.documentId && (
                <button type="button" onClick={() => openLibraryDocument(file.documentId as string)} className="px-2.5 py-1 rounded-lg text-xs font-medium text-white [background:var(--accent-primary,#123a5e)]" data-testid="generated-file-open">
                    {t('chat.files.open', 'Open')}
                </button>
            )}
            {file.webUrl && (
                <a href={file.webUrl} target="_blank" rel="noopener noreferrer" className="px-2.5 py-1 rounded-lg text-xs font-medium text-white [background:var(--accent-primary,#123a5e)]">
                    {t('chat.files.open_nextcloud', 'Open in Nextcloud Office')}
                </a>
            )}
            {url && (
                <a href={url} download={file.name || true} className="px-2.5 py-1 rounded-lg text-xs font-medium border border-[var(--border-subtle)] hover:bg-[var(--bg-secondary)]">
                    {t('chat.download', 'Download')}
                </a>
            )}
        </div>
    );
}

/** The plain card: an icon, the name and what it is, and the actions. */
export function FileCardRow({ file }: { file: GeneratedFile }) {
    const { t } = useTranslation();
    const kind = fileKind(file);
    const meta = fileMeta(file, t);
    // While the panel beside the chat shows this file, the card only says so.
    const shownName = useShownFile();
    const beside = besideName(file);
    const shown = !!beside && !!shownName && shownName.toLowerCase() === beside.toLowerCase();
    return (
        <div className="flex items-center gap-3 px-3 py-2.5 rounded-xl border border-[var(--border-subtle)] max-w-md bg-[var(--bg-tertiary)]">
            <div className="w-9 h-9 rounded-lg flex items-center justify-center text-base shrink-0 bg-[var(--bg-secondary)]" aria-hidden="true" data-file-kind={kind}>
                {FILE_KIND_ICON[kind]}
            </div>
            <div className="min-w-0 flex-1">
                <div className="text-sm font-medium truncate" title={file.name}>{file.name || t('chat.files.file', 'File')}</div>
                {meta && <div className="text-[11px] text-[var(--text-secondary)] truncate">{meta}</div>}
            </div>
            {shown
                ? <span className="shrink-0 text-xs text-[var(--text-secondary)]" data-testid="generated-file-shown">{t('chat_file_viewer.shown_right', 'Shown on the right')}</span>
                : <FileActions file={file} />}
        </div>
    );
}
