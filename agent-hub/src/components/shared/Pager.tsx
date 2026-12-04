import useTranslation from '../../hooks/useTranslation';
import { FOCUS_RING, TEXT_SM } from '@/ui/cx';

interface PagerProps {
    offset?: number;
    limit?: number;
    /** null/undefined = the host does not know yet: nothing is rendered. */
    total?: number | null;
    onOffset?: (offset: number) => void;
    className?: string;
    testId?: string;
}

function hasRows(total: PagerProps['total'], n: number): boolean {
    return total !== null && total !== undefined && Number.isFinite(n) && n > 0;
}

function suffixed(testId: string | undefined, suffix: string): string | undefined {
    return testId ? `${testId}-${suffix}` : undefined;
}

/**
 * Pager — the table footer of artboard 1d ("Rij 1–12 van 93 · Vorige ·
 * Volgende"): an offset/limit pager for a DataTable, whether the host pages
 * on the client (SoA: 93 loaded rows, 12 a page) or the server (access log).
 *
 * `total` is the number of rows the host KNOWS about. When it does not know
 * (null/undefined — the read has not landed, or failed), the pager renders
 * nothing: "Rows 1–12 of 0" would be a count nobody made. An empty table
 * (total 0) renders nothing too — the table's own empty state says why.
 *
 * Drawn in the kit's dialect: 13 px muted range text, Previous/Next as
 * ui/Button secondary at the small size (28 high).
 *
 * Previous/Next disable at the bounds rather than clamping silently; the
 * range text is one translatable sentence with three numbers, not three
 * fragments glued together.
 */
export default function Pager({ offset = 0, limit = 12, total = null, onOffset, className = '', testId = undefined }: PagerProps) {
    const { t } = useTranslation();
    const n = Number(total);
    if (!hasRows(total, n)) return null;
    const size = Math.max(1, Number(limit) || 1);
    const at = Math.min(Math.max(0, Number(offset) || 0), Math.max(0, n - 1));
    const from = at + 1;
    const to = Math.min(at + size, n);
    const prevDisabled = at <= 0;
    const nextDisabled = at + size >= n;
    const btn = `inline-flex h-[var(--ui-height-control-sm)] items-center px-3 rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] font-medium transition-colors enabled:hover:bg-[var(--ui-bg-subtle)] disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_RING}`;

    return (
        <div
            data-testid={testId}
            className={`flex items-center gap-2 px-4 py-2 text-[var(--ui-text-muted)] ${TEXT_SM} ${className}`.trim()}
        >
            <span className="tabular-nums" data-testid={suffixed(testId, 'range')}>
                {t('common.pager_range', 'Rows {from}–{to} of {total}', { from, to, total: n })}
            </span>
            <span className="ml-auto inline-flex gap-2">
                <button
                    type="button"
                    disabled={prevDisabled}
                    onClick={() => onOffset?.(Math.max(0, at - size))}
                    data-testid={suffixed(testId, 'prev')}
                    className={`${btn} ${prevDisabled ? '' : 'text-[var(--ui-text)]'}`.trim()}
                >
                    {t('common.previous', 'Previous')}
                </button>
                <button
                    type="button"
                    disabled={nextDisabled}
                    onClick={() => onOffset?.(at + size)}
                    data-testid={suffixed(testId, 'next')}
                    className={`${btn} ${nextDisabled ? '' : 'text-[var(--ui-text)]'}`.trim()}
                >
                    {t('common.next', 'Next')}
                </button>
            </span>
        </div>
    );
}
