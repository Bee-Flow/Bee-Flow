// The Privacy Shield "What happened" tab — evidence, where the other panes
// are policy.
//
// ── One cross-filter, not a dashboard ────────────────────────────────────
// Every panel here is both a READOUT and a CONTROL: an outcome pill, a
// finding, a KPI, a day in the chart, a pin or destination on the map, a
// person, a place, and every category chip — including the ones inside a log
// row. Filters STACK across eight axes, show as removable chips at the top,
// and every panel recounts, so you can always see what is left.
//
// The question an admin arrives with is a conjunction ("what did Sanne send
// to Gmail that day"); answering one axis at a time made you start over for
// the next.
//
// One exception: a health category (GDPR Art. 9) is an organisation total
// and never a control, so it can never narrow the people panel to the people
// it concerns. specialCategories.ts holds the rule; shieldFilters.toggleFilter
// refuses it, whichever control asks.
//
// ── Where the numbers come from ──────────────────────────────────────────
// Unfiltered: the server's aggregates for the whole window. Filtered: the
// loaded rows (≤200 per ledger), with a notice when that is not the whole
// window. The rules live in activityView.ts, shieldTotals.ts and
// shieldFindings.ts, which are pure and tested; this file holds the state.

import { Activity, Lock } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';

import { OUTCOME_WORDS, REGION_WORDS, surfaceLabel, useCategoryLabels, wordFor } from './activityLabels';
import { buildView, type ActivityView, type ViewInput } from './activityView';
import { ActivityBody } from './parts/ActivityBody';
import { ActivityHeader, type RangePreset } from './parts/ActivityHeader';
import { PAGE } from './parts/ActivityLog';
import type { Chip } from './parts/FilterBar';
import { FILTER_KEYS, removeFilter, toggleFilter } from './shieldFilters';
import { shieldCallCounts } from './shieldCallCounts';
import { formatDay, formatPeriod, intlLocale } from './shieldDates';
import { toStreamRows } from './shieldStream';
import useShieldActivityData from './useShieldActivity';
import { ALERT_SCORE_THRESHOLD, SAFETY_PII_ALERT } from '@/config/analyticsConfig';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { defaultRange } from '@/pages/settings/usage/RangeControl';
import { deriveRangeParams } from '@/utils/usageHelpers';
import LicenceLock from '../parts/LicenceLock';
import type { Region } from '../shieldPalette';
import { Banner } from '@/ui/Banner';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { EmptyState } from '@/ui/EmptyState';

type Filters = Record<string, unknown>;

interface Props {
    t: TranslateFn;
    shieldEnabled: boolean;
    licensed: boolean;
    visible?: boolean;
    upgradeUrl?: string | null;
    onGoTo?: (pane: string) => void;
    /** Kinds of personal data tools hold back, of all kinds (from the form). */
    toolHoldBack?: { held: number; total: number } | null;
    /** The organisation to read when it is not the caller's own (a platform admin's choice). */
    orgId?: string | null;
}

function Locked({ upgradeUrl, t }: Pick<Props, 'upgradeUrl' | 't'>) {
    return (
        <EmptyState
            icon={Lock}
            title={t('admin.shield_activity_locked_title', 'See what actually happened')}
            message={t('admin.shield_activity_locked_body', 'Activity reporting is part of the Enterprise plan.')}
            action={<div className="inline-block"><LicenceLock upgradeUrl={upgradeUrl} t={t}>{''}</LicenceLock></div>}
        />
    );
}

function Notes({ shieldEnabled, error, loading, empty, t }: { shieldEnabled: boolean; error: unknown; loading: boolean; empty: boolean; t: TranslateFn }) {
    return (
        <>
            {!shieldEnabled && (
                <Banner tone="warning" message={t('shield_management.admin_shield_activity_off_note', 'Organisation protection is off. Past activity and independently recorded checks remain available.')} />
            )}
            {!!error && (
                <Banner tone="danger" message={t('admin.shield_activity_error', 'Could not load activity. Reload the page to try again.')} />
            )}
            {loading && !error && (
                <p className={cx('m-0 py-6 text-center text-[var(--ui-text-muted)]', TEXT_SM)}>{t('admin.shield_loading', 'Loading settings...')}</p>
            )}
            {empty && !error && !loading && (
                <EmptyState icon={Activity} message={t('admin.shield_activity_empty', 'Nothing to show yet. Activity appears here once people start using the assistant.')} />
            )}
        </>
    );
}

/** The active filters as chips, in axis order, each named in words. */
function useChips(filters: Filters, view: ActivityView, catLabel: (id: string) => string, locale: string, t: TranslateFn): Chip[] {
    return useMemo(() => {
        const person = (id: string) => view.stream.find(r => r.person === id)?.personLabel || id;
        const words: Record<string, (v: string) => [string, string]> = {
            kind: v => [t('admin.shield_activity_d_kind', 'Kind'), catLabel(v)],
            person: v => [t('admin.shield_activity_col_person', 'Person'), person(v)],
            place: v => [t('shield_activity.col_started', 'Started in'), v],
            dest: v => [t('shield_activity.axis_dest', 'Destination'), v],
            region: v => [t('shield_activity.axis_region', 'Region'), wordFor(REGION_WORDS, v, t)],
            outcome: v => [t('shield_activity.axis_outcome', 'Outcome'), wordFor(OUTCOME_WORDS, v, t)],
            pii: () => ['', t('shield_activity.chip_pii', 'Contains personal data')],
            day: v => [t('shield_activity.axis_day', 'Day'), formatDay(v, locale, { weekday: true })],
        };
        return (FILTER_KEYS as string[]).filter(k => Object.hasOwn(filters, k)).map(key => {
            const [axis, label] = words[key](String(filters[key]));
            return { key, axis, label };
        });
    }, [filters, view.stream, catLabel, locale, t]);
}

export default function ActivityTab({ t, shieldEnabled, licensed, visible = true, upgradeUrl, onGoTo, toolHoldBack, orgId }: Props) {
    const { resolvedLocale: locale } = useTranslation();
    const [range, setRange] = useState(() => defaultRange('30d'));
    const rangeParams = useMemo(() => deriveRangeParams(range), [range]);
    const [filters, setFilters] = useState<Filters>({});
    const [openRow, setOpenRow] = useState<string | null>(null);
    const [shown, setShown] = useState(PAGE);
    const catLabel = useCategoryLabels(t);
    const data = useShieldActivityData({ enabled: licensed && visible, rangeParams, orgId });
    const placeLabel = useCallback((row: Record<string, unknown>) => surfaceLabel(row, t), [t]);

    // The editor passes a fresh object each render; key the memo on its numbers.
    const held = toolHoldBack?.held;
    const kindsTotal = toolHoldBack?.total;
    const holdBack = useMemo(() => (held === undefined || kindsTotal === undefined ? null : { held, total: kindsTotal }), [held, kindsTotal]);

    const { guard, integ, guardRows, egressRows, limit } = data;
    const stream = useMemo(() => toStreamRows(guardRows, egressRows, { placeLabel }), [guardRows, egressRows, placeLabel]);
    const view = useMemo(() => buildView({
        guard: guard as ViewInput['guard'], integ: integ as ViewInput['integ'],
        guardRows, egressRows, limit, rangeParams, toolHoldBack: holdBack,
        thresholds: { score: ALERT_SCORE_THRESHOLD, catches: SAFETY_PII_ALERT }, placeLabel,
    }, stream, filters, catLabel), [guard, integ, guardRows, egressRows, limit, rangeParams, holdBack, placeLabel, stream, filters, catLabel]);
    const chips = useChips(filters, view, catLabel, locale, t);
    const fmt = useMemo(() => {
        const nf = new Intl.NumberFormat(intlLocale(locale));
        return (n: number) => nf.format(n);
    }, [locale]);

    const reset = () => { setOpenRow(null); setShown(PAGE); };
    const set = (key: string, value: unknown) => { setFilters(f => toggleFilter(f, key, value)); reset(); };
    const remove = (key: string) => { setFilters(f => removeFilter(f, key)); reset(); };
    const clearAll = () => { setFilters({}); reset(); };
    const mapFilters = {
        ...view.mapData, catLabel,
        selectedKind: (filters.kind as string) || null,
        onSelectKind: (id: string | null) => (id === null ? remove('kind') : set('kind', id)),
        selectedRegion: (filters.region as Region) || null,
        onSelectRegion: (region: Region) => set('region', region),
    };

    // The licence gate sits below every hook on purpose: an early return above
    // them would make the hook ORDER depend on the licence, which React
    // forbids — and with the fetch disabled, the hooks above are cheap.
    if (!licensed) return <Locked upgradeUrl={upgradeUrl} t={t} />;

    const ready = !data.loading && !view.empty && !data.error;
    return (
        <div className={cx('flex min-h-0 flex-col gap-4 text-[var(--ui-text)]', TEXT_MD)}>
            <ActivityHeader
                period={formatPeriod(view.window.start, view.window.end, locale)}
                preset={range.preset}
                onPreset={(preset: RangePreset) => { setRange(r => ({ ...r, preset })); reset(); }}
                t={t}
            />
            <Notes shieldEnabled={shieldEnabled} error={data.error} loading={data.loading} empty={view.empty} t={t} />
            {ready && (
                <>
                    <ActivityCounts counts={shieldCallCounts(integ.summary)} fmt={fmt} t={t} />
                    <ActivityBody
                        view={view} filters={filters} chips={chips} set={set} remove={remove} clearAll={clearAll}
                        shown={shown} onMore={() => setShown(n => n + PAGE)}
                        openRow={openRow} onOpenRow={id => setOpenRow(v => (v === id ? null : id))}
                        mapFilters={mapFilters} integMap={integ.map || {}} onGoTo={onGoTo}
                        catLabel={catLabel} limit={limit} locale={locale} fmt={fmt} t={t}
                    />
                </>
            )}
        </div>
    );
}

function ActivityCounts({ counts, fmt, t }: {
    counts: ReturnType<typeof shieldCallCounts>;
    fmt: (n: number) => string;
    t: TranslateFn;
}) {
    const rows = [
        [t('shield_management.count_local', 'Detected on your own server'), counts.local],
        [t('shield_management.count_external', 'Detected on calls to external services'), counts.external],
        [t('shield_management.count_unresolved', 'Detected where the location was unresolved'), counts.unresolved],
        [t('shield_management.count_blocked', 'Detected on blocked calls'), counts.blocked],
        [t('shield_management.count_error', 'Detected on calls with errors'), counts.error],
        [t('shield_management.count_success', 'Detected on successful calls'), counts.success],
        [t('shield_management.count_unchecked', 'Unchecked calls'), counts.unchecked],
    ] as const;
    if (rows.every(([, n]) => n === null)) return null;
    return (
        <details className={cx('rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] p-3', TEXT_SM)}>
            <summary className="cursor-pointer font-semibold">{t('shield_management.window_counts', 'Tool calls across the selected date range')}</summary>
            <p className="m-0 mt-2 text-[var(--ui-text-muted)]">
                {t('shield_management.detection_evidence', 'The record can include findings from inputs, results and blocked calls. These counts do not establish which personal data was disclosed.')}
            </p>
            <dl className="mb-0 mt-2 grid gap-1">
                {rows.map(([label, n]) => n !== null && (
                    <div className="flex justify-between gap-3" key={label}>
                        <dt>{label}</dt><dd className="m-0 font-semibold">{fmt(n)}</dd>
                    </div>
                ))}
            </dl>
        </details>
    );
}
