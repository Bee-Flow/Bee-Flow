import { useTranslation } from '@/hooks/useTranslation';
import { cx } from './cx';

/**
 * Skeleton: grey shapes in the layout of what is loading. No full-page
 * spinners. `rows` draws list rows (an icon, a title and a meta line);
 * `paragraph` draws lines of text (a meeting summary, a document).
 */
interface SkeletonProps {
    variant?: 'rows' | 'paragraph';
    /** How many rows or lines. */
    count?: number;
    className?: string;
}

const LINE_WIDTHS = ['w-full', 'w-11/12', 'w-4/5', 'w-full', 'w-2/3'];
const SHAPE = 'rounded-[var(--ui-radius-sm)] bg-[var(--ui-bg-subtle)] motion-safe:animate-pulse';

export function Skeleton({ variant = 'rows', count = 3, className }: SkeletonProps) {
    const { t } = useTranslation();
    const items = Array.from({ length: count }, (_, i) => i);
    return (
        <div role="status" aria-label={t('ui_kit.loading', 'Loading')} className={cx('flex flex-col', variant === 'rows' ? 'gap-1' : 'gap-3', className)}>
            {variant === 'rows'
                ? items.map((i) => (
                    <div key={i} aria-hidden="true" className="flex h-[var(--ui-height-row-2)] items-center gap-3 px-3">
                        <div className={cx('size-5 shrink-0', SHAPE)} />
                        <div className="flex flex-1 flex-col gap-2">
                            <div className={cx('h-3 w-1/2', SHAPE)} />
                            <div className={cx('h-2.5 w-1/3', SHAPE)} />
                        </div>
                    </div>
                ))
                : items.map((i) => <div key={i} aria-hidden="true" className={cx('h-3', LINE_WIDTHS[i % LINE_WIDTHS.length], SHAPE)} />)}
        </div>
    );
}
