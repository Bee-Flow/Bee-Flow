/**
 * "In short": the period's outcomes as one stacked bar and a legend whose
 * pills filter on the outcome.
 *
 * It used to open with a paragraph that put the same numbers in prose; the
 * KPI cards and these pills already carry them, so the bar and the pills are
 * the whole card now. The counts ignore the outcome filter itself (the pills
 * are that filter), so choosing "Stopped" dims the others instead of zeroing
 * them.
 */

import { OUTCOME_WORDS, wordFor } from '../activityLabels';
import { OUTCOME_ORDER, type Outcome } from '../outcomes';
import type { Totals } from '../shieldTotals';
import { OUTCOME_FILL } from '../../shieldPalette';
import type { TranslateFn } from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_SM } from '@/ui/cx';
import { SegmentBar } from './miniCharts';
import { needsOutline, outcomeDot } from './outcomeDot';
import { Eyebrow } from './Panel';

/** 'passed', 'unchecked' and 'other' get a pill only when they happened. */
const ALWAYS: Outcome[] = ['replaced', 'stopped', 'tool', 'clean'];

interface Props {
    totals: Totals;
    selected: Outcome | null;
    onToggle: (outcome: Outcome) => void;
    fmt: (n: number) => string;
    t: TranslateFn;
}

export function InShort({ totals, selected, onToggle, fmt, t }: Props) {
    const shown = OUTCOME_ORDER.filter(o => ALWAYS.includes(o) || totals.outcomes[o] > 0);
    return (
        <div className="flex flex-col gap-3 p-4">
            <Eyebrow>{t('shield_activity.in_short', 'In short')}</Eyebrow>
            <div className="flex flex-col gap-2">
                <div className="overflow-hidden rounded">
                    <SegmentBar
                        height={12}
                        segments={shown.map(o => ({
                            key: o, value: totals.outcomes[o], fill: OUTCOME_FILL[o], dim: !!selected && selected !== o, outline: needsOutline(o),
                        }))}
                    />
                </div>
                <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('shield_activity.outcomes_label', 'Filter on what happened')}>
                    {shown.map(o => (
                        <button
                            key={o}
                            type="button"
                            aria-pressed={selected === o}
                            onClick={() => onToggle(o)}
                            className={cx(
                                'inline-flex h-8 items-center gap-2 rounded-full px-3 text-[var(--ui-text)] transition-[opacity,background-color]',
                                selected === o ? 'bg-[var(--ui-bg-selected)] font-medium' : 'bg-[var(--ui-bg-subtle)] hover:bg-[var(--ui-bg-hover)]',
                                selected && selected !== o && 'opacity-55',
                                TEXT_SM, FOCUS_RING,
                            )}
                        >
                            <span aria-hidden="true" className={outcomeDot(o)} />
                            {wordFor(OUTCOME_WORDS, o, t)}
                            <span className="font-semibold tabular-nums">{fmt(totals.outcomes[o])}</span>
                        </button>
                    ))}
                </div>
            </div>
        </div>
    );
}
