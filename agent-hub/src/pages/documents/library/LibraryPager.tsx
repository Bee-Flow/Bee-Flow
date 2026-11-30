// The library's pager: nothing while everything fits on one page, otherwise
// one compact line, "1–25 of 80", with arrows.

import { ChevronLeft, ChevronRight } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { IconButton } from '@/ui/IconButton';

export default function LibraryPager({ offset, limit, total, onOffset, testId }: {
    offset: number; limit: number; total: number | null | undefined; onOffset: (offset: number) => void; testId?: string;
}) {
    const { t } = useTranslation();
    const n = Number(total);
    if (!Number.isFinite(n) || n <= limit) return null;
    const at = Math.min(Math.max(0, offset), n - 1);
    const from = at + 1;
    const to = Math.min(at + limit, n);
    return (
        <div className="flex items-center justify-end gap-1 text-[length:var(--ui-text-sm)] text-[var(--ui-text-muted)]" data-testid={testId}>
            <span className="tabular-nums" data-testid={testId ? `${testId}-range` : undefined}>{t('doc_library.pager_range', '{from}–{to} of {total}', { from, to, total: n })}</span>
            <IconButton icon={ChevronLeft} size="sm" label={t('common.previous', 'Previous')} disabled={at <= 0} onClick={() => onOffset(Math.max(0, at - limit))} data-testid={testId ? `${testId}-prev` : undefined} />
            <IconButton icon={ChevronRight} size="sm" label={t('common.next', 'Next')} disabled={at + limit >= n} onClick={() => onOffset(at + limit)} data-testid={testId ? `${testId}-next` : undefined} />
        </div>
    );
}
