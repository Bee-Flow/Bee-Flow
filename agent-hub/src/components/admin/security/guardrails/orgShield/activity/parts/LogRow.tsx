/**
 * One entry in the log: when, who, where it started, what was found, what
 * happened, and where it went — and, opened, every fact the ledger kept.
 *
 * "What happened" keeps the stored action's own words for a shield event
 * ("Placeholders", "Hidden", "Sent anyway"), with the outcome's colour as
 * the dot, so the finer distinction is not lost to the five-way grouping.
 */

import { ChevronDown } from 'lucide-react';

import type { TranslateFn } from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { ENTRY_WORDS, OUTCOME_SHORT_WORDS, REGION_WORDS, actionLabel, wordFor } from '../activityLabels';
import { shortLocation } from '../egressMap/locationCopy';
import type { MapDestination } from '../egressMap/mapModel';
import type { StreamRow } from '../shieldStream';
import { isSpecialCategory } from '../specialCategories';
import { REGION_TEXT } from '../../shieldPalette';
import { detailPairs } from './logDetails';
import { outcomeDot } from './outcomeDot';

/** The log's columns; the header row uses the same template. */
/**
 * The log's columns. On a pane narrower than 1100px (a laptop beside the
 * settings nav) "Started in" folds under the person's name instead of taking
 * a column, so "What we found" keeps room for its chips.
 */
export const LOG_GRID = 'grid gap-3 grid-cols-[48px_minmax(0,160px)_minmax(0,1fr)_150px_170px_24px] @min-[1100px]/pane:grid-cols-[52px_150px_170px_minmax(0,1fr)_170px_190px_24px]';

/** A cell that only has its own column on a wide pane. */
export const WIDE_ONLY = '@max-[1099px]/pane:hidden';

function initials(name: string): string {
    return name.split(/\s+/).filter(Boolean).map(w => w[0]).slice(0, 2).join('').toUpperCase();
}

interface Props {
    row: StreamRow;
    open: boolean;
    onToggle: () => void;
    onPickKind: (kind: string) => void;
    catLabel: (id: string) => string;
    locale: string;
    t: TranslateFn;
}

function happened(row: StreamRow, t: TranslateFn): string {
    if (row.source === 'guard') return actionLabel(row.action, t);
    if (row.action === 'blocked') return t('admin.shield_activity_status_blocked', 'Stopped by the shield');
    return wordFor(OUTCOME_SHORT_WORDS, row.outcome, t);
}

function WentTo({ row, t }: { row: StreamRow; t: TranslateFn }) {
    if (row.source === 'egress') {
        return (
            <span className="min-w-0">
                <span className={cx('block truncate font-mono text-[var(--ui-text)]', TEXT_XS)} title={row.dest || undefined}>{row.dest || '—'}</span>
                <span className={cx('block truncate', TEXT_XS, row.region ? REGION_TEXT[row.region] : '')} title={row.region ? wordFor(REGION_WORDS, row.region, t) : undefined}>
                    {shortLocation(row as unknown as MapDestination, t)}
                </span>
            </span>
        );
    }
    return (
        <span className="min-w-0">
            <span className={cx('block truncate font-mono text-[var(--ui-text)]', TEXT_XS)} title={row.model || undefined}>{row.model || '—'}</span>
            <span className={cx('block truncate text-[var(--ui-text-muted)]', TEXT_XS)}>{wordFor(ENTRY_WORDS, row.entry, t)}</span>
        </span>
    );
}

const CHIP = cx('max-w-full truncate rounded-full border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] px-2 py-0.5 font-medium text-[var(--ui-text)]', TEXT_XS);

/**
 * The kinds found, each a filter toggle. A health category (GDPR Art. 9) is
 * never a filter: the server strips it from rows that carry a person, and
 * should one reach a row anyway (a person's own rows) it stays plain text.
 */
function Found({ row, onPickKind, catLabel, t }: Pick<Props, 'row' | 'onPickKind' | 'catLabel' | 't'>) {
    if (row.kinds.length === 0) return <span className={cx('text-[var(--ui-text-subtle)]', TEXT_XS)}>{t('shield_activity.nothing', 'nothing')}</span>;
    return (
        <>
            {row.kinds.map(k => (isSpecialCategory(k) ? (
                <span key={k} title={catLabel(k)} className={CHIP}>{catLabel(k)}</span>
            ) : (
                <button
                    key={k}
                    type="button"
                    onClick={(e) => { e.stopPropagation(); onPickKind(k); }}
                    title={catLabel(k)}
                    className={cx(CHIP, 'hover:border-[var(--ui-border-strong)]', FOCUS_RING)}
                >
                    {catLabel(k)}
                </button>
            )))}
        </>
    );
}

function Detail({ row, locale, t }: Pick<Props, 'row' | 'locale' | 't'>) {
    return (
        <div className="border-b border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] px-4 pb-4 pt-1 @min-[640px]/pane:pl-[80px]">
            <dl className={cx('m-0 grid grid-cols-1 gap-x-8 gap-y-1.5 @min-[700px]/pane:grid-cols-2 @min-[1100px]/pane:grid-cols-3', TEXT_SM)}>
                {detailPairs(row, t, locale).map(([k, v]) => (
                    <div key={k} className="flex justify-between gap-3 border-b border-[var(--ui-border)] pb-1">
                        <dt className="text-[var(--ui-text-muted)]">{k}</dt>
                        <dd className="m-0 min-w-0 break-words text-right font-medium text-[var(--ui-text)]">{v || '—'}</dd>
                    </div>
                ))}
            </dl>
        </div>
    );
}

export function LogRow({ row, open, onToggle, onPickKind, catLabel, locale, t }: Props) {
    return (
        <li>
            <div
                onClick={onToggle}
                className={cx(LOG_GRID, 'cursor-pointer items-center border-b border-[var(--ui-border)] px-4 py-2', TEXT_MD, open ? 'bg-[var(--ui-bg-subtle)]' : 'hover:bg-[var(--ui-bg-hover)]')}
            >
                <span className={cx('tabular-nums text-[var(--ui-text-muted)]', TEXT_SM)}>{row.time}</span>
                <span className="flex min-w-0 items-center gap-2">
                    <span aria-hidden="true" className={cx('grid size-6 shrink-0 place-items-center rounded-full bg-[var(--ui-bg-subtle)] font-semibold text-[var(--ui-text)]', TEXT_XS)}>
                        {initials(row.personLabel)}
                    </span>
                    <span className="min-w-0">
                        <span className="block truncate text-[var(--ui-text)]" title={row.personLabel || undefined}>{row.personLabel || '—'}</span>
                        <span className={cx('block truncate text-[var(--ui-text-muted)] @min-[1100px]/pane:hidden', TEXT_XS)}>{row.place}</span>
                    </span>
                </span>
                <span className={cx('truncate text-[var(--ui-text-muted)]', WIDE_ONLY)} title={row.place || undefined}>{row.place}</span>
                <span className="flex min-w-0 flex-wrap gap-1"><Found row={row} onPickKind={onPickKind} catLabel={catLabel} t={t} /></span>
                <span className="flex min-w-0 items-center gap-1.5 font-medium text-[var(--ui-text)]">
                    <span aria-hidden="true" className={outcomeDot(row.outcome)} />
                    <span className="truncate">{happened(row, t)}</span>
                </span>
                <WentTo row={row} t={t} />
                <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); onToggle(); }}
                    aria-expanded={open}
                    aria-label={t('admin.shield_activity_row_expand', 'Show the evidence for this row')}
                    className={cx('grid size-6 place-items-center rounded-[var(--ui-radius-sm)] text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-hover)] hover:text-[var(--ui-text)]', FOCUS_RING)}
                >
                    <ChevronDown className={cx('size-4 transition-transform', open && 'rotate-180')} aria-hidden="true" />
                </button>
            </div>
            {open && <Detail row={row} locale={locale} t={t} />}
        </li>
    );
}
