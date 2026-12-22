import { Activity, ArrowRight } from 'lucide-react';

import type { TranslateFn } from '@/hooks/useTranslation';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import type { ShieldEvidence } from '../activity/useShieldEvidence';
import { OUTCOME_TEXT } from '../shieldPalette';
import { toolGapCount } from '../tabs/checks/checksModel';
import type { GoTo } from './types';
import { QUIET_BTN } from '@/components/shared/adminUi';

interface Props {
    evidence: ShieldEvidence;
    t: TranslateFn;
    onGoTo: GoTo;
}

/**
 * Three numbers from the last 30 days, each in its outcome colour, and the
 * way into "What happened". Rendered only when the figures are KNOWN: the
 * caller leaves it out when the mount has no activity pane, the plan has no
 * monitoring, or the fetch failed — an unknown is never drawn as a zero.
 *
 * "Left with a tool" counts calls to outside services that carried personal
 * data; clean messages are not logged, so there is deliberately no "checked"
 * total here. When no call in the window was checked its zero means "not
 * looked", so it reads as a dash (checksModel.toolGapCount).
 */
export default function LastThirtyDays({ evidence, t, onGoTo }: Props) {
    const figures = [
        { id: 'replaced', n: evidence.replaced, cls: OUTCOME_TEXT.replaced, label: t('shield_overview.kpi_replaced', 'replaced') },
        { id: 'stopped', n: evidence.stopped, cls: OUTCOME_TEXT.stopped, label: t('shield_overview.kpi_stopped', 'stopped') },
        { id: 'tool', n: toolGapCount(evidence), cls: OUTCOME_TEXT.tool, label: t('shield_management.overview_kpi_tool', 'detected in tool calls') },
    ];
    return (
        <section
            aria-labelledby="org-shield-last-days"
            className="rounded-[var(--ui-radius-lg)] bg-[var(--ui-bg-surface)] border border-[var(--ui-border)] p-4 flex flex-col gap-3"
        >
            <div className="flex items-center gap-2">
                <Activity className="size-4 text-[var(--ui-text-muted)]" strokeWidth={1.75} aria-hidden="true" />
                <h4 id="org-shield-last-days" className={cx('m-0 font-semibold text-[var(--ui-text)]', TEXT_MD)}>
                    {t('shield_overview.last_days', 'Last {days} days', { days: evidence.days })}
                </h4>
                <button
                    type="button"
                    onClick={() => onGoTo('activity')}
                    className={`${QUIET_BTN} ml-auto -my-1`}
                >
                    {t('admin.shield_tab_activity', 'What happened')}
                    <ArrowRight className="w-3 h-3" aria-hidden="true" />
                </button>
            </div>
            <dl className="m-0 grid grid-cols-3 gap-2">
                {figures.map(f => (
                    // Column-reverse keeps the label first in the DOM (a dt before
                    // its dd) while the number is drawn on top; `justify-end` pins
                    // the pair to the TOP of the cell, so a label that wraps to two
                    // lines no longer pushes its number above the other two.
                    <div key={f.id} className="flex flex-col-reverse justify-end min-w-0">
                        <dt className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{f.label}</dt>
                        <dd className={cx('m-0 text-[length:var(--ui-text-2xl)] leading-[var(--ui-leading-2xl)] font-semibold tabular-nums', f.n === null ? 'text-[var(--ui-text-subtle)]' : f.cls)}>
                            {f.n === null ? '—' : f.n.toLocaleString()}
                        </dd>
                    </div>
                ))}
            </dl>
        </section>
    );
}
