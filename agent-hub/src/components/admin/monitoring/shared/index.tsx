import type { ReactNode } from 'react';
import { ArrowDown, ArrowUp, Minus } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { useLocaleFormat } from '@/hooks/useLocaleFormat';
import { usageSourceDetails } from '@/components/shared/usageAreaMeta';
import DashCard from '@/components/shared/dashboard/DashCard';
import StatTile from '@/components/shared/dashboard/StatTile';
import { CHIP } from '@/components/mcpLibrary/ui';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM } from '@/ui/cx';
import type { UsageRow, ModelRate } from '../drawer/drawerTypes';
import type { UsageRecord, CardProps, MetricTileProps } from '../shared.types';
import { fmt } from './SvgAreaChart';
import { fmtCost } from './ModelRow';
import { agentTypeName, callName } from './callLabels';

export { fmtCost, shortModel, SeriesDot } from './ModelRow';
export { fmt, Empty, SvgAreaChart } from './SvgAreaChart';
export { SortableTable } from './SortableTable';
export type { UsageRecord, ModelUsage, AgentUsage, ToolUsage, UsageSummary, ChartPoint, SortableColumn } from '../shared.types';

// ── Formatters ──────────────────────────────────────────────────────────────

// The GreenPT feed is in EUR. The ledger already applied the host's
// cache rate and currency conversion at the time of each call.
function recordedGreenptCost(row: UsageRow) {
    if (!row?.model?.startsWith('greenpt/')) return undefined;
    return Number.isFinite(row.estimated_cost) ? row.estimated_cost : undefined;
}

// Cache-aware provider cost for a usage row, given its rate entry `c`
// ({ input, output, cacheRead } per 1M tokens from the model-costs map).
// Cached input tokens are billed at the cached rate, not the full input rate —
// matches the backend computeCost. Falls back gracefully when cacheRead or
// cached_tokens are absent (e.g. redacted non-admin rows → cached defaults 0).
export function rowCost(row: UsageRow, c: ModelRate): number;
export function rowCost(row: UsageRow, c: ModelRate | undefined): number | null;
export function rowCost(row: UsageRow, c: ModelRate | undefined) {
    const recorded = recordedGreenptCost(row);
    if (recorded !== undefined) return recorded;
    if (!c) return null;
    const prompt = row?.prompt_tokens || 0;
    const completion = row?.completion_tokens || 0;
    const cached = row?.cached_tokens || 0;
    const uncached = Math.max(0, prompt - cached);
    const cacheRate = c.cacheRead && c.cacheRead > 0 ? c.cacheRead : (c.input || 0);
    return (uncached / 1e6) * (c.input || 0)
        + (cached / 1e6) * cacheRate
        + (completion / 1e6) * (c.output || 0);
}

export function fmtDuration(ms: number | undefined) {
    if (!ms) return '—';
    if (ms < 1000) return `${Math.round(ms)}ms`;
    return `${(ms / 1000).toFixed(1)}s`;
}

/**
 * When something happened, in the language on screen: "just now", "5 min ago",
 * "3 hr ago" within a day, then the day ("11 Nov"); the full date and time on hover.
 */
export function RelativeTime({ value }: { value: string | number | Date | null | undefined }) {
    const lf = useLocaleFormat();
    const text = lf.relative(value);
    if (!text) return <>—</>;
    return <time title={lf.dateTime(value)}>{text}</time>;
}

function fmtPct(n: number) {
    if (!n && n !== 0) return '—';
    const sign = n > 0 ? '+' : '';
    return `${sign}${n.toFixed(1)}%`;
}


// A ledger `source` named by the area it rolls up to (the shared vocabulary in
// shared/usageAreas.generated.mjs, the same meta the Settings usage pages
// read), so the AI Monitor and Usage & Monitoring use one set of names.
// An unknown source keeps its raw name under "Other".
export const getSourceDetails = (source: string | null | undefined, t?: (key: string, fallback: string) => string) =>
    usageSourceDetails(source, t);

// ── Base UI ─────────────────────────────────────────────────────────────────

/** A titled card on the dashboard surface (the shared DashCard). */
export function Card({ title, children, action, className }: CardProps) {
    return <DashCard title={title} action={action} className={className}>{children}</DashCard>;
}

/** A section with a heading above a table (the table is its own card). */
export function TablePanel({ title, meta, action, children, className = '' }: { title: string; meta?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
    return (
        <section aria-label={title} className={`flex min-w-0 flex-col gap-2 ${className}`}>
            <div className="flex items-end justify-between gap-3">
                <div className="min-w-0">
                    <h3 className="m-0 text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)] font-semibold text-[var(--ui-text)]">{title}</h3>
                    {meta && <p className={cx('m-0 mt-0.5 text-[var(--ui-text-muted)]', TEXT_SM)}>{meta}</p>}
                </div>
                {action}
            </div>
            {children}
        </section>
    );
}

function DeltaHint({ delta, note }: { delta?: number | null; note?: ReactNode }) {
    if (delta == null && !note) return null;
    const d = delta ?? 0;
    const DeltaIcon = d > 0 ? ArrowUp : d < 0 ? ArrowDown : Minus;
    const tone = d > 0 ? 'text-[var(--ui-success)]' : d < 0 ? 'text-[var(--ui-danger)]' : 'text-[var(--ui-text-muted)]';
    return (
        <span className="inline-flex flex-wrap items-center gap-1.5">
            {delta != null && (
                <span className={cx('inline-flex items-center gap-0.5 font-medium tabular-nums', tone)}>
                    <DeltaIcon className="size-3" aria-hidden="true" />
                    {fmtPct(delta)}
                </span>
            )}
            {note && <span>{note}</span>}
        </span>
    );
}

/** A KPI: the shared StatTile, with the change against the previous period as its hint. */
export function MetricTile({ label, value, subtitle, delta, deltaLabel, testId }: MetricTileProps) {
    return <StatTile label={label} value={value} hint={<DeltaHint delta={delta} note={subtitle || deltaLabel} />} testId={testId} />;
}

// ── Agent row (Overview's top agents) ───────────────────────────────────────

export function AgentRow({ agent: a, onClick }: { agent: UsageRecord; onClick?: () => void }) {
    const { t } = useTranslation();
    return (
        <button
            type="button"
            onClick={onClick}
            className={cx('flex w-full items-center justify-between gap-3 rounded-[var(--ui-radius-md)] border-b border-[var(--ui-border)] px-2 py-2.5 text-left last:border-b-0 hover:bg-[var(--ui-bg-hover)]', FOCUS_RING)}
        >
            <span className="flex min-w-0 items-center gap-2">
                {/* A type is a label, not a status: the neutral chip for every type. */}
                <span className={CHIP}>{agentTypeName(a.agent_type || 'chat', t)}</span>
                <span className={cx('truncate font-medium text-[var(--ui-text)]', TEXT_MD)}>{callName(a, t)}</span>
            </span>
            <span className={cx('flex shrink-0 items-center gap-4 tabular-nums', TEXT_SM)}>
                <span className="font-medium text-[var(--ui-text)]">{t('admin_monitoring.shared_n_tok', '{n} tok', { n: fmt(a.total_tokens) })}</span>
                <span className="text-[var(--ui-text-muted)]">{t('admin_monitoring.shared_n_calls', '{n} calls', { n: a.calls })}</span>
                <span className="min-w-[56px] text-right text-[var(--ui-text-muted)]">{fmtCost(a.estimated_cost || 0)}</span>
            </span>
        </button>
    );
}
