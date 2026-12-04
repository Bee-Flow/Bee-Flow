// What the overview shows instead of rows: skeleton rows while it loads (never a page spinner), the failure with
// Try again, the first visit (upload or a template), and the empty results of a filter or a search, each with the
// way back.
import { Upload, LayoutTemplate } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { FileKindMark } from '@/components/files/fileParts';
import { ListHeads } from './OverviewList';
import { COLUMNS, MENU_SLOT } from './rowParts';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';

const BAR = 'rounded bg-[var(--ui-bg-subtle)] motion-safe:animate-pulse';

/** The list while it loads: its own headings and rows of the list's height and columns, so nothing moves when it is there. */
export function SkeletonRows() {
    const { t } = useTranslation();
    return (
        <div className="@container min-w-0" data-testid="overview-skeleton">
            <ListHeads boxes={false} />
            <ul className="m-0 flex list-none flex-col gap-0.5 p-0" role="status" aria-label={t('documents.library.loading', 'Loading documents…')} data-testid="overview-loading">
                {[0, 1, 2, 3, 4, 5].map((i) => (
                    <li key={i} className="flex min-h-14 items-center gap-2.5 px-2 py-1.5">
                        <span className="size-7 shrink-0 rounded-[var(--ui-radius-sm)] bg-[var(--ui-bg-subtle)]" />
                        <span className="flex min-w-0 flex-1 flex-col gap-2">
                            <span className={cx('h-3 w-2/3', BAR)} />
                            <span className={cx('h-2.5 w-1/3', BAR)} />
                        </span>
                        <span className="size-8 shrink-0" />
                        <span className={COLUMNS}>
                            <span className={cx('h-2.5 w-16', BAR)} />
                            <span className={cx('h-2.5 w-20', BAR)} />
                            <span className={cx('h-2.5 w-16', BAR)} />
                        </span>
                        <span className={MENU_SLOT} />
                    </li>
                ))}
            </ul>
        </div>
    );
}

export function LoadFailed({ onRetry }: { onRetry: () => void }) {
    const { t } = useTranslation();
    return (
        <div role="alert" className={cx('flex items-center gap-3 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border-strong)] px-4 py-3 text-[var(--ui-text)]', TEXT_SM)}>
            <span className="flex-1">{t('documents.library.load_failed', 'The documents could not be loaded.')}</span>
            <Button size="sm" variant="secondary" onClick={onRetry}>{t('documents.retry', 'Try again')}</Button>
        </div>
    );
}

/** The first visit: what comes here, and the two ways to start. */
export function FirstVisit({ onUpload, onTemplate }: { onUpload: () => void; onTemplate: () => void }) {
    const { t } = useTranslation();
    return (
        <div className="mx-auto flex max-w-[520px] flex-col items-center gap-4 py-12 text-center" data-testid="overview-empty">
            <div className="flex gap-4" aria-hidden="true">
                {(['word', 'spreadsheet', 'presentation', 'pdf'] as const).map((kind) => <FileKindMark key={kind} kind={kind} inked />)}
            </div>
            <h2 className={'m-0 text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]'}>{t('documents_overview.empty.title', 'No documents yet')}</h2>
            <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_MD)}>
                {t('documents_overview.empty.body', 'Everything you work with comes here: files you upload, what you make with Bee in a chat, and what colleagues share with you.')}
            </p>
            <div className="flex flex-wrap justify-center gap-2">
                <Button variant="secondary" icon={Upload} onClick={onUpload} data-testid="overview-empty-upload">{t('documents_overview.new.upload', 'Upload a file')}</Button>
                <Button variant="secondary" icon={LayoutTemplate} onClick={onTemplate} data-testid="overview-empty-template">{t('documents_overview.new.template', 'From a template')}</Button>
            </div>
            <p className={cx('m-0 mt-4 flex w-full items-center justify-center gap-2 rounded-[var(--ui-radius-lg)] border border-dashed border-[var(--ui-border-strong)] px-4 py-5 text-[var(--ui-text-muted)]', TEXT_SM)}>
                <Upload aria-hidden="true" className="size-4" />{t('documents_overview.empty.drop', 'You can also drop files here')}
            </p>
        </div>
    );
}

/** Nothing under these filters (or in the archive, or in this folder), with the way back. */
export function NothingHere({ text, action, onAction }: { text: string; action: string; onAction: () => void }) {
    return (
        <div className="flex flex-col items-center gap-3 py-12 text-center" data-testid="overview-nothing">
            <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_MD)}>{text}</p>
            <Button size="sm" variant="secondary" onClick={onAction}>{action}</Button>
        </div>
    );
}

/** No search results: what was searched (and when not everything could be), where else to look, and clearing the search. */
export function NoResults({ query, cut = false, onClear }: { query: string; cut?: boolean; onClear: () => void }) {
    const { t } = useTranslation();
    // Cut: the names of older protected files were not searched, so nothing found is not the whole answer.
    const said = cut
        ? t('documents_overview.search.none_cut', 'Nothing found for ‘{query}’ in your most recent files. Older protected files were not searched by name.', { query })
        : t('documents_overview.search.none', 'Nothing found for ‘{query}’.', { query });
    return (
        <div className="flex flex-col items-center gap-2 py-12 text-center" data-testid="overview-no-results">
            <p className={cx('m-0 font-medium text-[var(--ui-text)]', TEXT_MD)}>{said}</p>
            <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('documents_overview.search.try_chats', 'Looking in a chat? Try Search (Ctrl K).')}</p>
            <Button size="sm" variant="secondary" onClick={onClear}>{t('documents_overview.search.clear', 'Clear the search')}</Button>
        </div>
    );
}
