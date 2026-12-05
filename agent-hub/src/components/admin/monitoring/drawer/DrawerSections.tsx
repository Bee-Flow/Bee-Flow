import type { ReactNode } from 'react';
import { DrawerSection } from '@/components/shared/SideDrawer';
import type { DetailType, ModelRate, UsageRow } from './drawerTypes';
import { useTranslation } from '@/hooks/useTranslation';
import { fmt, fmtCost, fmtDuration, rowCost, SeriesDot } from '../shared';
import { CHIP } from '@/components/mcpLibrary/ui';
import { useLocaleFormat } from '@/hooks/useLocaleFormat';
import { agentTypeName, callName } from '../shared/callLabels';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';

interface StatsProps {
    type: DetailType;
    data: UsageRow;
    costPerModel: Record<string, number>;
}

function Stat({ value, label }: { value: ReactNode; label: ReactNode }) {
    return (
        <div className="min-w-0 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] px-3 py-2.5">
            <div className="truncate text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)] font-semibold tabular-nums text-[var(--ui-text)]">{value}</div>
            <div className={cx('mt-0.5 text-[var(--ui-text-muted)]', TEXT_XS)}>{label}</div>
        </div>
    );
}

/** Calls, total tokens and cost (billed when the org pays as it goes, otherwise the estimate from list prices). */
export function DrawerStats({ type, data, costPerModel }: StatsProps) {
    const { t } = useTranslation();
    const billed = Number(data.billed_cost || 0);
    const raw = type === 'model' && costPerModel[data.model as string]
        ? costPerModel[data.model as string]
        : (data.estimated_cost || 0);
    const isPayg = billed > 0;
    return (
        <div className="grid grid-cols-3 gap-2">
            <Stat value={fmt(data.calls || 0)} label={t('admin_monitoring.drawer_calls', 'Calls')} />
            <Stat value={fmt(data.total_tokens || 0)} label={t('admin_monitoring.drawer_total_tokens', 'Total tokens')} />
            <Stat value={fmtCost(isPayg ? billed : raw)} label={isPayg ? t('admin_polish.drawer_billed_raw', 'Billed (raw {cost})', { cost: fmtCost(raw) }) : t('admin_monitoring.overview_est_cost', 'Est. cost')} />
        </div>
    );
}

function Line({ label, children }: { label: ReactNode; children: ReactNode }) {
    return (
        <div className={cx('flex items-center justify-between gap-3', TEXT_SM)}>
            <span className="text-[var(--ui-text-muted)]">{label}</span>
            <span className="font-medium tabular-nums text-[var(--ui-text)]">{children}</span>
        </div>
    );
}

interface BreakdownProps {
    type: DetailType;
    data: UsageRow;
    modelCosts: Record<string, ModelRate | undefined>;
}

/** Input vs output tokens, plus the model's list prices per 1M tokens or the agent's type. */
export function DrawerBreakdown({ type, data, modelCosts }: BreakdownProps) {
    const { t } = useTranslation();
    const rate = type === 'model' ? modelCosts[data.model as string] : undefined;
    return (
        <DrawerSection label={t('admin_monitoring.drawer_breakdown', 'Breakdown')}>
            <div className="flex flex-col gap-2 rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] p-3">
                <Line label={<span className="inline-flex items-center gap-1.5"><SeriesDot color="var(--chart-1)" square />{t('admin_monitoring.drawer_input_tokens', 'Input tokens')}</span>}>{fmt(data.prompt_tokens || 0)}</Line>
                <Line label={<span className="inline-flex items-center gap-1.5"><SeriesDot color="var(--chart-4)" square />{t('admin_monitoring.drawer_output_tokens', 'Output tokens')}</span>}>{fmt(data.completion_tokens || 0)}</Line>
                {rate && (
                    <>
                        <div className="h-px bg-[var(--ui-border)]" />
                        <Line label={t('admin_monitoring.drawer_input_rate', 'Input rate')}>{t('admin_monitoring.drawer_rate_in', '{price}/1M tokens', { price: `€${rate.input}` })}</Line>
                        <Line label={t('admin_monitoring.drawer_output_rate', 'Output rate')}>{t('admin_monitoring.drawer_rate_out', '{price}/1M tokens', { price: `€${rate.output}` })}</Line>
                    </>
                )}
                {type === 'agent' && data.agent_type && (
                    <Line label={t('admin_monitoring.drawer_agent_type', 'Agent type')}><span className={CHIP}>{agentTypeName(data.agent_type, t)}</span></Line>
                )}
            </div>
        </DrawerSection>
    );
}

function CallCard({ call: r, type, rate }: { call: UsageRow; type: DetailType; rate: ModelRate | undefined }) {
    const { t } = useTranslation();
    const lf = useLocaleFormat();
    const cost = rowCost(r, rate);
    return (
        <li className={cx('rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] px-3 py-2', TEXT_SM)}>
            <div className="mb-1 flex justify-between gap-3">
                <span className="text-[var(--ui-text-muted)]" title={lf.dateTime(r.timestamp)}>{lf.relative(r.timestamp) || '—'}</span>
                <span className="font-medium tabular-nums text-[var(--ui-text)]">{cost != null ? fmtCost(cost) : '—'}</span>
            </div>
            <div className={cx('flex flex-wrap gap-x-3 gap-y-0.5 tabular-nums text-[var(--ui-text-muted)]', TEXT_XS)}>
                {type !== 'model' && <span>{r.model || '—'}</span>}
                {type !== 'agent' && <span>{callName(r, t)}</span>}
                <span>{t('admin_monitoring.drawer_in_n', '{n} in', { n: fmt(r.prompt_tokens) })}</span>
                <span>{t('admin_monitoring.drawer_out_n', '{n} out', { n: fmt(r.completion_tokens) })}</span>
                <span className="text-[var(--ui-text-subtle)]">{fmtDuration(r.duration_ms)}</span>
            </div>
        </li>
    );
}

interface RelatedCallsProps {
    type: DetailType;
    calls: UsageRow[];
    modelCosts: Record<string, ModelRate | undefined>;
}

/** The last calls that went through this model or agent. */
export function RelatedCalls({ type, calls, modelCosts }: RelatedCallsProps) {
    const { t } = useTranslation();
    return (
        <DrawerSection label={t('admin_monitoring.drawer_recent_calls', 'Recent calls ({n})', { n: calls.length })}>
            {calls.length === 0 ? (
                <p className={cx('m-0 py-4 text-center text-[var(--ui-text-muted)]', TEXT_MD)}>{t('admin_monitoring.drawer_no_recent', 'No recent calls found')}</p>
            ) : (
                <ul className="m-0 flex list-none flex-col gap-2 p-0">
                    {calls.map((r, i) => <CallCard key={i} call={r} type={type} rate={modelCosts[r.model as string]} />)}
                </ul>
            )}
        </DrawerSection>
    );
}
