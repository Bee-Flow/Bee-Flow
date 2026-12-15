import { useState } from 'react';
import { BookOpen, Download, Loader2 } from 'lucide-react';
import { messageOf } from '@/utils/caughtError';
import useTranslation from '@/hooks/useTranslation';
import type { FormDownloadTarget, FormFieldDef } from '../PublicFormRenderer.types';

/** Human file size. 1 decimal from MB up, none below — "0.9 kB" reads as noise. */
function fileSize(bytes: unknown): string {
    const n = Number(bytes);
    if (!Number.isFinite(n) || n <= 0) return '';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${Math.round(n / 1024)} kB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** The extension, upper-cased, as a type chip: PDF, DOCX. */
function fileKind(filename: unknown): string {
    const m = /\.([a-z0-9]{1,5})$/i.exec(String(filename || ''));
    return m ? m[1].toUpperCase() : '';
}

const downloadClass = 'flex items-center gap-3 px-3 py-2.5 border transition [border-color:var(--border-default)] [border-radius:var(--app-radius)] [background:var(--bg-card,var(--bg-secondary))] [color:var(--text-primary)] [text-decoration:none]';

/** Native downloads for cookie sessions. Embedded clients can instead
 * supply a download action that attaches a session header. No target means
 * no link, so an unavailable file cannot download this page as a document. */
export function FormDownload({ field, href }: { field: FormFieldDef; href?: FormDownloadTarget | null }) {
    const { t } = useTranslation();
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);
    const meta = [fileKind(field.filename), fileSize(field.size)].filter(Boolean).join(' · ');
    if (!href) return <FormDownloadUnavailable field={field} meta={meta} />;
    const download = async () => {
        if (busy || typeof href !== 'function') return;
        setBusy(true);
        setFailed(false);
        try { await href(); }
        catch { setFailed(true); }
        finally { setBusy(false); }
    };
    const content = (
        <>
            <span aria-hidden="true" className="flex items-center justify-center flex-shrink-0 w-[34px] h-[34px] [border-radius:999px] [background:var(--app-primary-soft)] [color:var(--app-primary)]">
                {busy ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
            </span>
            <span className="min-w-0 flex flex-col text-left">
                <span className="text-sm font-medium truncate">{field.filename || 'Download'}</span>
                {meta ? <span className="text-xs text-[var(--text-secondary)]">{meta}</span> : null}
            </span>
        </>
    );
    return (
        <div className="flex flex-col gap-1 text-left" data-testid={`form-download-${field.name}`}>
            {field.label ? <span className="text-sm font-medium text-[var(--text-primary)]">{field.label}</span> : null}
            {typeof href === 'string'
                ? <a href={href} download={field.filename || true} className={downloadClass}>{content}</a>
                : <button type="button" onClick={download} className={downloadClass} disabled={busy} aria-busy={busy}>{content}</button>}
            {failed && <p role="alert" className="text-xs text-[var(--error)]">{t('forms.public_file_failed', 'Could not download this file. Please try again.')}</p>}
            {field.help ? <p className="text-xs text-[var(--text-muted)]">{field.help}</p> : null}
        </div>
    );
}

/**
 * "Open in Notebooks" — the download's twin for a document you want to work
 * with rather than file away.
 *
 * It is a BUTTON, not a link, because opening is a write: the server copies the
 * document into a new notebook and only then is there an address to go to. That
 * also means it can fail, so it says so instead of navigating nowhere.
 *
 * Without a handler (the builder preview) it renders inert, exactly as the
 * download does — the author sees the shape without a live notebook being made
 * every time they look at the page.
 */
export function FormOpenInNotebooks({ field, onOpen }: { field: FormFieldDef; onOpen?: ((field: FormFieldDef) => Promise<unknown>) | null }) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const meta = [fileKind(field.filename), fileSize(field.size)].filter(Boolean).join(' · ');

    const open = async () => {
        if (!onOpen || busy) return;
        setBusy(true);
        setError(null);
        try {
            await onOpen(field);
        } catch (e) {
            setError(messageOf(e, 'Could not open this in Notebooks.'));
            setBusy(false);
        }
        // No setBusy(false) on success: the page is navigating away, and
        // flipping the button back first makes it look like nothing happened.
    };

    return (
        <div className="flex flex-col gap-1 text-left" data-testid={`form-notebook-${field.name}`}>
            {field.label ? (
                <span className="text-sm font-medium text-[var(--text-primary)]">{field.label}</span>
            ) : null}
            <button
                type="button"
                onClick={open}
                disabled={!onOpen || busy}
                aria-disabled={!onOpen || busy}
                className="flex items-center gap-3 px-3 py-2.5 border transition text-left disabled:opacity-60 [border-color:var(--border-default)] [border-radius:var(--app-radius)] [background:var(--bg-card,var(--bg-secondary))] [color:var(--text-primary)]!"
            >
                <span
                    aria-hidden="true"
                    className="flex items-center justify-center flex-shrink-0 w-[34px] h-[34px] [border-radius:999px] [background:var(--app-primary-soft)] [color:var(--app-primary)]"
                >
                    {busy ? <Loader2 size={16} className="animate-spin" /> : <BookOpen size={16} />}
                </span>
                <span className="min-w-0 flex flex-col">
                    <span className="text-sm font-medium truncate">
                        {busy ? 'Opening in Notebooks…' : (field.filename || 'Open in Notebooks')}
                    </span>
                    {meta ? <span className="text-xs text-[var(--text-secondary)]">{meta}</span> : null}
                </span>
            </button>
            {error ? <p className="text-xs [color:#ef4444]!" role="alert">{error}</p> : null}
            {field.help ? <p className="text-xs text-[var(--text-muted)]">{field.help}</p> : null}
        </div>
    );
}

/** The same card, inert — shown when there is no link to give (also the builder preview). */
function FormDownloadUnavailable({ field, meta }: { field: FormFieldDef; meta: string }) {
    return (
        <div className="flex flex-col gap-1 text-left" data-testid={`form-download-${field.name}`}>
            {field.label ? (
                <span className="text-sm font-medium text-[var(--text-primary)]">{field.label}</span>
            ) : null}
            <div
                className="flex items-center gap-3 px-3 py-2.5 border [border-color:var(--border-default)] [border-radius:var(--app-radius)] [background:var(--bg-card,var(--bg-secondary))] [color:var(--text-secondary)] [opacity:0.65]"
                aria-disabled="true"
            >
                <span
                    aria-hidden="true"
                    className="flex items-center justify-center flex-shrink-0 w-[34px] h-[34px] [border-radius:999px] [background:var(--bg-tertiary)] [color:var(--text-tertiary)]"
                >
                    <Download size={16} />
                </span>
                <span className="min-w-0 flex flex-col">
                    <span className="text-sm font-medium truncate">{field.filename || 'Download'}</span>
                    {meta ? <span className="text-xs">{meta}</span> : null}
                </span>
            </div>
            {field.help ? <p className="text-xs text-[var(--text-muted)]">{field.help}</p> : null}
        </div>
    );
}
