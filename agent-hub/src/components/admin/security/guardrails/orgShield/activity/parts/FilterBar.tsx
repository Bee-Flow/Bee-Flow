/**
 * The filter bar: one removable chip per active axis, "Clear all", and how
 * many of the loaded messages and calls are left.
 *
 * Under it, only while a filter is on AND a fetch hit its ceiling, the
 * sample notice. Once filtered, every figure is counted over the rows we
 * hold, and for a busy organisation that is not the whole window: presenting
 * such a count as a total is the bug the server-side aggregates exist to
 * prevent, so the notice is not optional.
 */

import { ListFilter, X } from 'lucide-react';

import type { TranslateFn } from '@/hooks/useTranslation';
import { Banner } from '@/ui/Banner';
import { Button } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_SM } from '@/ui/cx';

export interface Chip {
    key: string;
    /** Dim prefix naming the axis ("Kind", "Started in"); empty for a self-explaining chip. */
    axis: string;
    label: string;
}

interface Props {
    chips: Chip[];
    onRemove: (key: string) => void;
    onClear: () => void;
    shown: number;
    total: number;
    capped: boolean;
    t: TranslateFn;
}

export function FilterBar({ chips, onRemove, onClear, shown, total, capped, t }: Props) {
    return (
        <div className="flex min-h-[var(--ui-height-control)] flex-wrap items-center gap-2">
            <ListFilter className="size-4 shrink-0 text-[var(--ui-text-muted)]" strokeWidth={1.75} aria-hidden="true" />
            {chips.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5">
                    {chips.map(chip => (
                        // A removable chip: the selected-filter fill, an X that says what a click does.
                        <button
                            key={chip.key}
                            type="button"
                            onClick={() => onRemove(chip.key)}
                            className={cx(
                                'inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full bg-[var(--ui-bg-selected)] pl-3 pr-2 font-medium text-[var(--ui-text)] transition-colors hover:bg-[var(--ui-bg-hover)]',
                                TEXT_SM, FOCUS_RING,
                            )}
                        >
                            {chip.axis && <span className="font-normal text-[var(--ui-text-muted)]">{chip.axis}</span>}
                            {chip.label}
                            <X className="size-3.5" aria-hidden="true" />
                            <span className="sr-only">{t('admin.shield_activity_chip_remove', 'Remove this filter')}</span>
                        </button>
                    ))}
                    <Button variant="ghost" size="sm" onClick={onClear}>
                        {t('admin.shield_activity_clear_all', 'Clear all')}
                    </Button>
                </div>
            ) : (
                <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {t('shield_activity.no_filter', 'Showing everything. Click anything below to narrow it down — filters stack.')}
                </span>
            )}
            <span className={cx('ml-auto whitespace-nowrap tabular-nums text-[var(--ui-text-muted)]', TEXT_SM)}>
                {capped
                    ? t('shield_activity.count_capped', '{n} of the latest {total} messages & calls', { n: shown, total })
                    : t('shield_activity.count', '{n} of {total} messages & calls', { n: shown, total })}
            </span>
        </div>
    );
}

export function SampleNotice({ limit, t }: { limit: number; t: TranslateFn }) {
    return (
        <Banner
            tone="info"
            message={t('admin.shield_activity_sampled',
                'While a filter is on, the figures are counted over the most recent {n} rows rather than the whole period — so treat them as "at least".',
                { n: limit })}
        />
    );
}
