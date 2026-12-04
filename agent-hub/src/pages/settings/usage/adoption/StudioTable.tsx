import { ChevronRight } from 'lucide-react';
import { Fragment, useState } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_SM } from '@/ui/cx';
import { SearchField } from '@/ui/fields';
import { Card, EmptyInline, FilterChipBar, Sparkline } from '../kit';
import { CELL_SUB, HINT, TABLE, TD, TD_R, TH, TH_R } from '../kitClasses';
import { DeltaPill } from '../shell';
import type { ChipValue } from '../kit.types';
import type { AdoptionKind } from './adoption.types';
import { kindMeta, usageNoun } from './kindMeta';
import { fInt, fMoney } from './format';
import StudioDrilldown from './StudioDrilldown';

type T = ReturnType<typeof useTranslation>['t'];

/** The Studio rail's three groups, plus cowork with the AI kinds. */
const KIND_GROUP: Readonly<Record<string, 'build' | 'ai' | 'bundle'>> = Object.freeze({
    automation: 'build', datatable: 'build', app: 'build', webpage: 'build', document: 'build', form: 'build', project: 'build',
    agent: 'ai', skill: 'ai', kb: 'ai', meeting: 'ai', cowork: 'ai',
    playbook: 'bundle', solution: 'bundle',
});

interface StudioTableProps {
    kinds: AdoptionKind[];
    currency: string;
    /** Query string of the adoption reads, for the inline drill-down. */
    qs: string;
    /** "6 Oct – 5 Nov 2026 · all groups". */
    scopeLabel: string;
    /** Page-wide compare switch: off hides the trend deltas. */
    compare?: boolean;
}

function NoSignal() {
    const { t } = useTranslation();
    return <span className={cx('italic text-[var(--ui-text-muted)]', TEXT_SM)}>{t('adoption.studio_no_signal', 'no signal')}</span>;
}

function TrendCell({ k, compare }: { k: AdoptionKind; compare: boolean }) {
    return (
        <span className="inline-flex items-center justify-end gap-2.5">
            <Sparkline values={k.trend} color="var(--ui-text-muted)" />
            {k.deltaPct == null
                ? <span className="text-[var(--ui-text-muted)]">—</span>
                : <DeltaPill delta={k.deltaPct} unit="pct" compare={compare} />}
        </span>
    );
}

const COLS = 8;

interface KindRowProps { k: AdoptionKind; currency: string; compare: boolean; open: boolean; onToggle: (kind: string) => void; panelId: string }

function KindRow({ k, currency, compare, open, onToggle, panelId }: KindRowProps) {
    const { t } = useTranslation();
    const meta = kindMeta(k.kind, t);
    const Icon = meta.icon;
    const usesWhat = k.usage ? usageNoun(k.usage.label, t) : t('adoption.studio_no_signal_sub', 'no usage signal');
    return (
        <tr className={cx('hover:bg-[var(--ui-bg-hover)]', open && 'bg-[var(--ui-bg-subtle)]')}>
            <td className={TD}>
                <button type="button" onClick={() => onToggle(k.kind)} aria-expanded={open} aria-controls={open ? panelId : undefined}
                    className={cx('flex cursor-pointer items-center gap-2 rounded-[var(--ui-radius-sm)] border-0 bg-transparent p-0 text-left', FOCUS_RING)}>
                    <ChevronRight className={cx('size-4 shrink-0 text-[var(--ui-text-muted)] transition-transform', open && 'rotate-90 text-[var(--ui-text)]')} strokeWidth={1.75} aria-hidden="true" />
                    <span className="grid size-8 shrink-0 place-items-center rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]">
                        <Icon className="size-4" strokeWidth={1.75} aria-hidden="true" />
                    </span>
                    <span className="min-w-0">
                        <span className="block font-medium text-[var(--ui-text)]">{meta.label}</span>
                        <span className={CELL_SUB}>{usesWhat}</span>
                    </span>
                </button>
            </td>
            <td className={TD_R}>{fInt(k.total)}</td>
            <td className={TD_R}>{fInt(k.published)}</td>
            <td className={TD_R}>{fInt(k.makers)}</td>
            <td className={TD_R}>{k.usage ? fInt(k.usage.people) : <NoSignal />}</td>
            <td className={TD_R}>{k.usage ? `${fInt(k.usage.events)} ${usageNoun(k.usage.label, t)}` : <NoSignal />}</td>
            <td className={TD_R}>{k.cost == null ? '—' : fMoney(k.cost, currency)}</td>
            <td className={cx(TD, 'text-right')}><TrendCell k={k} compare={compare} /></td>
        </tr>
    );
}

function headers(t: T): string[] {
    return [
        t('adoption.studio_col_kind', 'Kind'), t('adoption.studio_col_total', 'In org'), t('adoption.studio_col_published', 'Published'),
        t('adoption.studio_col_makers', 'Makers'), t('adoption.studio_col_people', 'People using'), t('adoption.studio_col_uses', 'Uses'),
        t('adoption.studio_col_cost', 'AI cost'), t('adoption.studio_col_trend', 'Trend'),
    ];
}

/** Chips (All kinds · Build · AI · Bundle) and the search box over the kind names. */
function Toolbar({ group, onGroup, count, query, onQuery }: { group: ChipValue; onGroup: (g: ChipValue) => void; count: number; query: string; onQuery: (q: string) => void }) {
    const { t } = useTranslation();
    const options = [
        { value: 'all', label: t('adoption.studio_filter_all_kinds', 'All kinds'), count },
        { value: 'build', label: t('adoption.studio_filter_build', 'Build') },
        { value: 'ai', label: t('adoption.studio_filter_ai', 'AI') },
        { value: 'bundle', label: t('adoption.studio_filter_bundle', 'Bundle') },
    ];
    return (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 p-3">
            <FilterChipBar size="sm" value={group} onChange={onGroup} options={options} />
            <SearchField value={query} onChange={onQuery} label={t('adoption.studio_search', 'Search kinds')}
                placeholder={t('adoption.studio_search_placeholder', 'Search')} wrapperClassName="w-[220px]" />
        </div>
    );
}

/**
 * Studio adoption: one row per kind the organisation has (a kind with nothing
 * in it is hidden), how many exist, are published, who built them, how many
 * people use them and what their AI costs. A kind nothing records the use of
 * says "no signal" instead of a zero. A row is a button that opens the kind's
 * drill-down in a full-width row right under it.
 */
export default function StudioTable({ kinds, currency, qs, scopeLabel, compare = true }: StudioTableProps) {
    const { t } = useTranslation();
    const [group, setGroup] = useState<ChipValue>('all');
    const [query, setQuery] = useState('');
    const [openKind, setOpenKind] = useState<string | null>(null);
    const present = (kinds || []).filter(k => k.total > 0);
    const needle = query.trim().toLowerCase();
    const shown = present
        .filter(k => group === 'all' || KIND_GROUP[k.kind] === group)
        .filter(k => !needle || kindMeta(k.kind, t).label.toLowerCase().includes(needle));
    const toggle = (kind: string) => setOpenKind(cur => (cur === kind ? null : kind));
    return (
        <div>
            <Card>
                <Toolbar group={group} onGroup={setGroup} count={present.length} query={query} onQuery={setQuery} />
                {shown.length === 0 ? <EmptyInline text={t('adoption.studio_empty', 'Nothing built in Studio yet.')} /> : (
                    <div className="overflow-x-auto">
                        <table className={cx(TABLE, 'min-w-[900px]')}>
                            <thead>
                                <tr>
                                    {headers(t).map((h, i) => (
                                        <th key={h} scope="col" className={i === 0 ? TH : TH_R}>{h}</th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {shown.map(k => (
                                    <Fragment key={k.kind}>
                                        <KindRow k={k} currency={currency} compare={compare} open={openKind === k.kind} onToggle={toggle} panelId={`studio-drill-${k.kind}`} />
                                        {openKind === k.kind && (
                                            <tr id={`studio-drill-${k.kind}`} className="bg-[var(--ui-bg-subtle)]">
                                                <td colSpan={COLS} className="border-t border-[var(--ui-border)] p-0 text-left">
                                                    <StudioDrilldown kind={k} qs={qs} currency={currency} scopeLabel={scopeLabel} />
                                                </td>
                                            </tr>
                                        )}
                                    </Fragment>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </Card>
            <p className={cx(HINT, 'mt-2')}>
                {t('adoption.studio_people_note', 'People using: distinct members who ran, opened or chatted with something of this kind in the period (a machine run counts for the person who started it).')}{' '}
                {t('adoption.studio_no_signal_note', 'No signal: nothing records use of this kind yet; the count and the makers are still exact.')}
            </p>
        </div>
    );
}
