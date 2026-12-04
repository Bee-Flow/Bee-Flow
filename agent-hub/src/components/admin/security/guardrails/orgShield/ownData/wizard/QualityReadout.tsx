import type { TranslateFn } from '@/hooks/useTranslation';
import { cx, TEXT_SM } from '@/ui/cx';
import { falseAlarmsLine, findsLine, verdictLine } from '../ownDataCopy';
import type { Summary } from '../ownDataModel';
import { verdictFor } from '../ownDataModel';

/**
 * "Finds 19 of 20 · 1 false alarm", and one plain sentence on what that
 * means. The small print names the size of the test set on purpose: a
 * perfect score on four sentences is not a perfect type.
 */
function QualityReadout({ summary, stale, t }: { summary: Summary; stale: boolean; t: TranslateFn }) {
    const verdict = verdictFor(summary);
    const good = verdict === 'perfect' || verdict === 'good';
    return (
        <div role="status" className="flex flex-col gap-0.5">
            <p className="m-0 flex items-baseline gap-2 flex-wrap">
                <span className="text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)] font-semibold text-[var(--ui-text)]">{findsLine(summary.found, summary.total, t)}</span>
                <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{falseAlarmsLine(summary.falseAlarms, t)}</span>
            </p>
            <p className={cx('m-0', TEXT_SM, good ? 'text-[var(--success-ink)]' : 'text-[var(--warning-ink)]')}>{verdictLine(verdict, t)}</p>
            <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                {t('shield_data.measured_on', 'Measured on your {n} test sentences.', { n: summary.sentences })}
                {stale && ` ${t('shield_data.result_stale', 'You changed the settings after this test. Press Test again.')}`}
            </p>
        </div>
    );
}

export default QualityReadout;
