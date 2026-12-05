/**
 * "Worth a look": the findings beside "In short", each with the filter that
 * shows its rows and, where one exists, the pane that fixes it. Drawn inside
 * its own card (ActivityBody), so the list is as tall as it needs to be.
 */

import { ArrowRight, Check, ListFilter, MapPinOff, ScanSearch, TriangleAlert } from 'lucide-react';

import type { TranslateFn } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { isShowing, type Finding, type FindingAction, type FindingId, type FindingTone } from '../shieldFindings';
import { findingCopy } from './findingCopy';
import { Eyebrow } from './Panel';

const TILE: Record<FindingTone, string> = {
    warn: 'bg-[color-mix(in_srgb,var(--warning)_16%,transparent)] text-[var(--warning-ink)]',
    info: 'bg-[color-mix(in_srgb,var(--info-ink)_12%,transparent)] text-[var(--info-ink)]',
    good: 'bg-[color-mix(in_srgb,var(--success-ink)_12%,transparent)] text-[var(--success-ink)]',
};

/** The icon says what KIND of finding it is; the tile's colour says how much it matters. */
const ICON: Record<FindingId, typeof Check> = {
    tool_pii: TriangleAlert,
    via_network: MapPinOff,
    unknown: TriangleAlert,
    low_score: TriangleAlert,
    many_catches: ScanSearch,
    protected: Check,
};

interface Props {
    findings: Finding[];
    filters: Record<string, unknown>;
    onShow: (action: FindingAction) => void;
    onGoTo?: (pane: string) => void;
    fmt: (n: number) => string;
    t: TranslateFn;
}

function FindingCard({ finding, showing, onShow, onGoTo, fmt, t }: Omit<Props, 'findings' | 'filters'> & { finding: Finding; showing: boolean }) {
    const { title, body } = findingCopy(finding, t, fmt);
    const Icon = ICON[finding.id];
    const { action } = finding;
    return (
        <li className="grid grid-cols-[24px_minmax(0,1fr)] gap-3 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] p-3">
            <span aria-hidden="true" className={`grid size-6 place-items-center rounded-[var(--ui-radius-sm)] ${TILE[finding.tone]}`}>
                <Icon className="size-3.5" aria-hidden="true" />
            </span>
            <div className="flex min-w-0 flex-col gap-1">
                <p className={cx('m-0 font-semibold text-[var(--ui-text)]', TEXT_MD)}>{title}</p>
                {body && <p className={cx('m-0 text-[var(--ui-text-muted)] [text-wrap:pretty]', TEXT_SM)}>{body}</p>}
                {(action || (finding.link && onGoTo)) && (
                    <div className="mt-1 flex flex-wrap gap-2">
                        {action && (
                            <Button variant="secondary" size="sm" icon={ListFilter} aria-pressed={showing} onClick={() => onShow(action)}>
                                {showing ? t('shield_activity.showing_these', 'Showing these') : t('shield_activity.show_these', 'Show these')}
                            </Button>
                        )}
                        {finding.link && onGoTo && (
                            <Button variant="ghost" size="sm" onClick={() => onGoTo(finding.link as string)}>
                                {t('shield_activity.fix_tools_link', 'Hold kinds back from tools')}
                                <ArrowRight className="size-4" aria-hidden="true" />
                            </Button>
                        )}
                    </div>
                )}
            </div>
        </li>
    );
}

export function WorthALook({ findings, filters, onShow, onGoTo, fmt, t }: Props) {
    return (
        <div className="flex flex-col gap-2 p-4">
            <div className="flex items-center gap-2">
                <Eyebrow>{t('shield_activity.worth_a_look', 'Worth a look')}</Eyebrow>
                <span className={cx('text-[var(--ui-text-subtle)]', TEXT_XS)}>
                    {findings.length === 1
                        ? t('shield_activity.findings_one', '1 finding')
                        : t('shield_activity.findings_many', '{n} findings', { n: findings.length })}
                </span>
            </div>
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {findings.map(f => (
                    <FindingCard
                        key={f.id}
                        finding={f}
                        showing={isShowing(f, filters)}
                        onShow={onShow}
                        onGoTo={onGoTo}
                        fmt={fmt}
                        t={t}
                    />
                ))}
            </ul>
        </div>
    );
}
