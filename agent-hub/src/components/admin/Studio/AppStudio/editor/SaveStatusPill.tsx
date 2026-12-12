import { AlertTriangle, Check, Loader2, X } from 'lucide-react';
import type { RefObject } from 'react';
import type { SaveNotice } from './saveNotices';
import { sayMsg } from '../tests/sayMsg';
import AnchoredMenu from '@/components/shared/AnchoredMenu';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import { saveFailureNeedsChoice, saveFailureRetryable, saveFailureText, type SaveFailureKind } from './saveFailure';

/**
 * App Studio editor — what autosave has to say, in two pieces (Studio
 * artboard 1b):
 *
 *   SaveStatusChip     the 11px "Saved · v12" chip beside the app name
 *                      (radius 999, border-default). "Saving…" while a save is
 *                      in flight; the version is the canvas version the shell
 *                      already tracks.
 *   SaveNoticeCapsule  the 32px "⚠ 1 to check" capsule right of the segments
 *                      (radius 10, --warning border, --warning-ink text) — a
 *                      button that opens SaveNoticesPanel. It exists only when
 *                      the server actually said something about the last save,
 *                      so it can never nag. A failed save turns it into the
 *                      --error capsule with Retry (or Choose, after a conflict).
 *   SaveNoticesPanel   the list behind the capsule, one row per server entry.
 *
 * Colours are the theme's status tokens only: --warning / --warning-ink and
 * --error / --error-ink (the artboard's #8a5a00 is the light-theme value of
 * --warning-ink; the repo's hygiene test forbids the literal).
 */

interface SaveStatusChipProps {
    status?: string | null;
    version?: number | string | null;
}

export function SaveStatusChip({ status, version = null }: SaveStatusChipProps) {
    const { t } = useTranslation();
    const saving = status === 'saving';
    // A failed save is not "Saved": the chip said so beside the capsule that said it was not.
    const failed = status === 'error';
    let label: string;
    if (saving) label = t('app_studio.header.saving', 'Saving…');
    else if (failed) label = t('studio_editor.save.chip_not_saved', 'Not saved');
    else label = version != null
        ? t('app_studio.header.saved_version', 'Saved · v{version}', { version })
        : t('app_studio.header.saved', 'Saved');
    return (
        <span
            role="status"
            data-testid="save-status-chip"
            data-save-status={status || 'idle'}
            title={label}
            // A very narrow header shows the chip only while a save is under way: "Saved" is the normal state,
            // and a failed save has the capsule further along the row.
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2 py-[3px] text-[11px] leading-none border-[var(--border-default)] text-[var(--text-tertiary)] @max-[36rem]/edhead:not-data-[save-status=saving]:hidden"
        >
            {saving && <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />}
            {failed && <AlertTriangle className="h-3 w-3 [color:var(--error)]" aria-hidden="true" />}
            {!saving && !failed && <Check className="h-3 w-3 [color:var(--success)]" aria-hidden="true" />}
            {/* A narrow header keeps the icon; the words stay for screen readers and as the tooltip. */}
            <span className="@max-[955px]/edhead:sr-only">{label}</span>
        </span>
    );
}

interface SaveNoticeCapsuleProps {
    status?: string | null;
    error?: string | null;
    /** Why the save failed; said as a plain sentence, with Retry only when trying again can help. */
    errorKind?: SaveFailureKind | null;
    onRetry?: () => void;
    noticeCount?: number;
    noticesOpen?: boolean;
    onToggleNotices?: () => void;
}

/**
 * The plain sentence for the kind, in the person's language; a caller that gives none keeps its
 * own words. A rejected definition says so here too: the validator's sentences are in the list
 * behind "What to check".
 */
function failedSaveLine(errorKind: SaveFailureKind | null, error: string | null | undefined, t: TranslateFn): string {
    if (errorKind) return saveFailureText(errorKind, t);
    return error || t('app_studio.header.save_failed', 'Saving failed');
}

/**
 * What the capsule of a failed save offers to do: try again when that can help, or open the
 * choice again after a conflict dialog was closed without choosing (saving again meets the other
 * version and asks again). Null when neither applies.
 */
function failedSaveAction(errorKind: SaveFailureKind | null, t: TranslateFn): string | null {
    // Says what there is to choose: the header may show only this word and the count beside it.
    if (saveFailureNeedsChoice(errorKind)) return t('studio_builders.choose_version', 'Choose a version');
    if (!errorKind || saveFailureRetryable(errorKind)) return t('app_studio.header.retry', 'Retry');
    return null;
}

type FailedSaveCapsuleProps = Pick<SaveNoticeCapsuleProps, 'error' | 'errorKind' | 'onRetry' | 'noticeCount' | 'noticesOpen' | 'onToggleNotices'>;

function FailedSaveCapsule({ error, errorKind = null, onRetry, noticeCount = 0, noticesOpen = false, onToggleNotices }: FailedSaveCapsuleProps) {
    const { t } = useTranslation();
    const sentence = failedSaveLine(errorKind, error, t);
    const action = onRetry ? failedSaveAction(errorKind, t) : null;
    return (
        <span
            className="inline-flex h-8 min-w-0 max-w-72 items-center gap-1.5 whitespace-nowrap rounded-[10px] border px-2.5 text-xs font-medium [border-color:color-mix(in_srgb,var(--error)_40%,transparent)] [color:var(--error-ink)]! [background:color-mix(in_srgb,var(--error)_8%,transparent)]"
            role="status"
            title={sentence}
            data-testid="save-notice-capsule"
            data-tone="error"
        >
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {/* A narrow header keeps the icon and what can be done; the sentence stays as the tooltip and for screen readers. */}
            <span className="truncate @max-[44rem]/edhead:sr-only">
                {sentence}
            </span>
            {/* The line above is the FIRST of several — offer the rest. */}
            {noticeCount > 1 || (errorKind === 'invalid' && noticeCount > 0) ? (
                <button
                    type="button"
                    onClick={onToggleNotices}
                    aria-expanded={noticesOpen}
                    className="shrink-0 font-semibold underline underline-offset-2"
                >
                    {noticeCount > 1
                        ? t('app_studio.header.all_notices', 'All {count}', { count: noticeCount })
                        : t('studio_editor.save.what_to_check', 'What to check')}
                </button>
            ) : null}
            {action ? (
                <button type="button" onClick={onRetry} className="shrink-0 font-semibold underline underline-offset-2">
                    {action}
                </button>
            ) : null}
        </span>
    );
}

export function SaveNoticeCapsule({ status, error, errorKind = null, onRetry, noticeCount = 0, noticesOpen = false, onToggleNotices }: SaveNoticeCapsuleProps) {
    const { t } = useTranslation();
    if (status === 'error') {
        return <FailedSaveCapsule error={error} errorKind={errorKind} onRetry={onRetry} noticeCount={noticeCount} noticesOpen={noticesOpen} onToggleNotices={onToggleNotices} />;
    }
    if (noticeCount > 0) {
        const toCheck = noticeCount === 1
            ? t('app_studio.header.to_check_one', '1 to check')
            : t('app_studio.header.to_check', '{count} to check', { count: noticeCount });
        return (
            <button
                type="button"
                onClick={onToggleNotices}
                aria-expanded={noticesOpen}
                aria-label={toCheck}
                title={toCheck}
                className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-[10px] border px-2.5 text-xs font-medium border-[var(--warning)] text-[var(--warning-ink)] bg-[var(--bg-card)]"
                data-testid="save-notice-capsule"
                data-tone="warning"
            >
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {/* A narrow header keeps the icon and the number; the sentence stays as the name and the tooltip. */}
                <span className="@max-4xl/edhead:hidden" aria-hidden="true">{toCheck}</span>
                <span className="hidden tabular-nums @max-4xl/edhead:inline" aria-hidden="true">{noticeCount}</span>
            </button>
        );
    }
    return null;
}

/** One row of the panel: a save notice, plus where "Show me" goes (absent when the path no longer resolves). */
export type PanelNotice = Pick<SaveNotice, 'kind' | 'path' | 'message' | 'msg'> & { hint?: string; target?: unknown };

interface SaveNoticesPanelProps<N extends PanelNotice> {
    open: boolean;
    anchorRef: RefObject<HTMLElement | null>;
    notices: N[];
    onShow: (entry: N) => void;
    onClose: () => void;
}

/**
 * The list behind the capsule: one row per server entry, in the server's
 * words. Portalled (AnchoredMenu) so the center column's overflow-x-clip —
 * and any other ancestor — can never cut it off; the capsule may sit anywhere
 * in a wrapped header row and the panel still lays out fully on screen.
 */
export function SaveNoticesPanel<N extends PanelNotice>({ open, anchorRef, notices, onShow, onClose }: SaveNoticesPanelProps<N>) {
    const { t } = useTranslation();
    return (
        <AnchoredMenu
            open={open}
            onClose={onClose}
            anchorRef={anchorRef}
            align="right"
            width={320}
            role="dialog"
            aria-label={t('app_studio.header.notices_aria', 'What the last save reported')}
            className="p-2 [background:var(--bg-secondary)]!"
        >
            <div className="flex items-center justify-between gap-2 px-1 pb-1.5">
                <span className="text-[11px] font-semibold text-[var(--text-tertiary)]">
                    {t('app_studio.header.notices_title', 'From the last save')}
                </span>
                <button
                    type="button"
                    onClick={onClose}
                    aria-label={t('app_studio.header.close', 'Close')}
                    className="rounded p-0.5 hover:bg-[var(--bg-tertiary)] text-[var(--text-tertiary)]"
                >
                    <X className="h-3 w-3" aria-hidden="true" />
                </button>
            </div>
            <ul className="flex max-h-64 flex-col gap-1.5 overflow-y-auto">
                {notices.map((entry, i) => (
                    <li
                        key={`${entry.kind}-${entry.path}-${i}`}
                        className="rounded-md px-2 py-1.5 bg-[var(--bg-tertiary)]"
                    >
                        <div className="text-xs text-[var(--text-primary)]">{sayMsg(t, entry.msg ?? null, entry.message)}</div>
                        {entry.hint && !entry.msg ? (
                            <div className="mt-0.5 text-[11px] text-[var(--text-tertiary)]">{entry.hint}</div>
                        ) : null}
                        {entry.target ? (
                            <button
                                type="button"
                                onClick={() => onShow(entry)}
                                className="mt-1 text-[11px] font-semibold underline underline-offset-2 text-[var(--accent-primary)]"
                            >
                                {t('app_studio.header.show_me', 'Show me')}
                            </button>
                        ) : null}
                    </li>
                ))}
            </ul>
        </AnchoredMenu>
    );
}

