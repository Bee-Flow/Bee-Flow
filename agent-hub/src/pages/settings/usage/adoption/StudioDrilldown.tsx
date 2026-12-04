import { Activity, Euro, EyeOff, Hammer, PackageOpen, Send, Users } from 'lucide-react';
import { useState } from 'react';
import { useAdoptionStudioItems } from '@/api/queries/usageAdoption';
import { useTranslation } from '@/hooks/useTranslation';
import { cx, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { Card, EmptyInline, FilterChipBar, MetricCard, MetricGrid, SectionTitle, ShowMore } from '../kit';
import { CELL_SUB, HEADING, HINT, META, TABLE, TD, TD_R, TH, TH_R } from '../kitClasses';
import type { ChipValue } from '../kit.types';
import type { AdoptionItem, AdoptionKind, AdoptionStudioItems, Audience } from './adoption.types';
import { fAgo, fDate, fInt, fMoney } from './format';
import { kindMeta, usageNoun } from './kindMeta';

type T = ReturnType<typeof useTranslation>['t'];

const PAGE = 25;

interface StudioDrilldownProps {
    kind: AdoptionKind;
    qs: string;
    currency: string;
    /** "6 Oct – 5 Nov 2026 · all groups". */
    scopeLabel: string;
}

function audienceLabel(a: Audience, t: T): string {
    if (a === 'org') return t('adoption.drill_aud_org', 'Whole organisation');
    if (a === 'group') return t('adoption.drill_aud_group', 'One or more groups');
    if (a === 'public') return t('adoption.drill_aud_public', 'Public');
    return t('adoption.drill_aud_private', 'Private to the maker');
}

function DrillKpis({ kind: k, data, currency }: { kind: AdoptionKind; data: AdoptionStudioItems | null; currency: string }) {
    const { t } = useTranslation();
    const noSignal = t('adoption.studio_no_signal', 'no signal');
    return (
        <MetricGrid min={150} gap={8}>
            <MetricCard icon={Send} color="var(--chart-1)" label={t('adoption.drill_published', 'Published')} value={fInt(k.published)} />
            <MetricCard icon={Hammer} color="var(--success)" label={t('adoption.drill_makers', 'Makers')} value={fInt(k.makers)}
                subtitle={t('adoption.drill_makers_new', '{n} new this period', { n: fInt(k.newInPeriod) })} />
            <MetricCard icon={Users} color="var(--chart-1)" label={t('adoption.drill_people', 'People using')} value={k.usage ? fInt(k.usage.people) : noSignal} />
            <MetricCard icon={Activity} color="var(--warning)" label={k.usage ? usageNoun(k.usage.label, t) : t('adoption.drill_uses', 'Uses')} value={k.usage ? fInt(k.usage.events) : noSignal} />
            <MetricCard icon={Euro} color="var(--warning)" label={t('adoption.drill_cost', 'AI cost')} value={k.cost == null ? '—' : fMoney(k.cost, currency)} />
            <MetricCard icon={PackageOpen} color="var(--ui-text-muted)" label={t('adoption.drill_unused', 'Unused this period')} value={data ? fInt(data.unused.length) : '—'}
                subtitle={t('adoption.drill_unused_sub', 'published, but nobody used them')} />
        </MetricGrid>
    );
}

function ItemRow({ item, currency }: { item: AdoptionItem; currency: string }) {
    const { t, resolvedLocale } = useTranslation();
    const muted = `${TD} text-[var(--ui-text-muted)]`;
    return (
        <tr>
            <td className={TD}>
                <span className="block font-medium">{item.name}</span>
                <span className={CELL_SUB}>{t('adoption.drill_by', 'by {name}', { name: item.ownerName })}</span>
            </td>
            <td className={muted}>{audienceLabel(item.audience, t)}</td>
            <td className={muted}>{fDate(item.createdAt, resolvedLocale)}</td>
            <td className={muted}>{fAgo(item.lastUsedAt, t)}</td>
            <td className={TD_R}>{fInt(item.people)}</td>
            <td className={TD_R}>{fInt(item.uses)}</td>
            <td className={TD_R}>{item.cost == null ? '—' : fMoney(item.cost, currency)}</td>
        </tr>
    );
}

/**
 * The item rows. "Unused" is the server's list (published or shared, no use in
 * the period); a kind nothing records the use of has no such filter.
 */
function ItemsTable({ data, currency, hasSignal }: { data: AdoptionStudioItems; currency: string; hasSignal: boolean }) {
    const { t } = useTranslation();
    const [filter, setFilter] = useState<ChipValue>('all');
    const [shown, setShown] = useState(PAGE);
    const unusedIds = new Set(data.unused.map(u => u.id));
    const unused = data.items.filter(i => unusedIds.has(i.id));
    const rows = hasSignal && filter === 'unused' ? unused : data.items;
    const cols = [
        t('adoption.drill_col_name', 'Name'), t('adoption.drill_col_audience', 'Audience'), t('adoption.drill_col_created', 'Created'),
        t('adoption.drill_col_last', 'Last used'), t('adoption.drill_col_people', 'People'), t('adoption.drill_col_uses', 'Uses'), t('adoption.drill_col_cost', 'AI cost'),
    ];
    const options = [
        { value: 'all', label: t('adoption.studio_filter_all', 'All'), count: data.items.length },
        { value: 'unused', label: t('adoption.drill_filter_unused', 'Unused'), count: unused.length },
    ];
    const chips = hasSignal ? <FilterChipBar size="sm" value={filter} onChange={(v) => { setFilter(v); setShown(PAGE); }} options={options} /> : undefined;
    return (
        <div>
            <SectionTitle right={chips}>
                {t('adoption.drill_items_title', 'All items · {n}', { n: fInt(data.total) })}
            </SectionTitle>
            <Card>
                {rows.length === 0 ? <EmptyInline text={t('adoption.drill_items_empty', 'Nothing to list.')} /> : (
                    <div className="overflow-x-auto">
                        <table className={TABLE}>
                            <thead><tr>{cols.map((c, i) => (
                                <th key={c} scope="col" className={i < 4 ? TH : TH_R}>{c}</th>
                            ))}</tr></thead>
                            <tbody>{rows.slice(0, shown).map(i => <ItemRow key={i.id} item={i} currency={currency} />)}</tbody>
                        </table>
                    </div>
                )}
                {rows.length > shown && (
                    <ShowMore onMore={() => setShown(n => n + PAGE)} label={t('adoption.show_more', 'Show more ({n} remaining)', { n: rows.length - shown })} />
                )}
            </Card>
        </div>
    );
}

function SidePanels({ data, currency }: { data: AdoptionStudioItems; currency: string }) {
    const { t, resolvedLocale } = useTranslation();
    const counts = data.items.reduce<Record<string, number>>((m, i) => { m[i.audience] = (m[i.audience] || 0) + 1; return m; }, {});
    return (
        <div className="flex flex-col gap-3">
            <Card title={t('adoption.drill_audience_title', 'Who it is for')}>
                <ul className="space-y-1">{(['org', 'group', 'private', 'public'] as Audience[]).filter(a => counts[a]).map(a => (
                    <li key={a} className={cx('flex justify-between text-[var(--ui-text-muted)]', TEXT_SM)}><span>{audienceLabel(a, t)}</span><span className="tabular-nums text-[var(--ui-text)]">{fInt(counts[a])}</span></li>
                ))}</ul>
            </Card>
            <Card title={t('adoption.drill_top_title', 'Who uses it most')} right={<span className={cx('inline-flex items-center gap-1 text-[var(--ui-text-muted)]', TEXT_XS)}><EyeOff className="size-3.5" strokeWidth={1.75} aria-hidden="true" />{t('adoption.drill_names_hidden', 'names hidden')}</span>}>
                {data.topPeople.length === 0 ? <EmptyInline text={t('adoption.drill_top_empty', 'Nobody in this period.')} /> : (
                    <ol className="space-y-1" aria-label={t('adoption.drill_top_title', 'Who uses it most')}>{data.topPeople.map(p => (
                        <li key={p.person} className={cx('flex justify-between gap-2', TEXT_SM)}><span className="text-[var(--ui-text)]">{p.person}</span>
                            <span className="tabular-nums text-[var(--ui-text-muted)]">{`${fInt(p.uses)} · ${fMoney(p.cost, currency)}`}</span></li>
                    ))}</ol>
                )}
                <p className={cx(META, 'mt-3 block')}>{t('adoption.drill_top_note', 'Always pseudonymous here. Reveal names on the Adoption page; every reveal is recorded.')}</p>
            </Card>
            <Card title={t('adoption.drill_unused_title', 'Published but unused · {n}', { n: data.unused.length })}>
                {data.unused.length === 0 ? <EmptyInline text={t('adoption.drill_unused_empty', 'Everything published was used.')} /> : (
                    <ul className="space-y-2">{data.unused.map(u => (
                        <li key={u.id} className={TEXT_SM}><span className="block text-[var(--ui-text)]">{u.name}</span>
                            <span className={CELL_SUB}>{t('adoption.drill_unused_by', 'by {name} · published {date}', { name: u.ownerName, date: fDate(u.publishedAt, resolvedLocale) })}</span></li>
                    ))}</ul>
                )}
                <p className={cx(META, 'mt-3 block')}>{t('adoption.drill_makers_note', 'Makers are shown by name: building something is organisational metadata, using it is not.')}</p>
            </Card>
        </div>
    );
}

/**
 * The drill-down of one Studio kind: its numbers, every item with who built
 * it and how much it was used, who uses the kind most (pseudonymous, always)
 * and what was published but not used in the period.
 */
export default function StudioDrilldown({ kind, qs, currency, scopeLabel }: StudioDrilldownProps) {
    const { t } = useTranslation();
    const meta = kindMeta(kind.kind, t);
    const query = useAdoptionStudioItems<AdoptionStudioItems>(qs, kind.kind);
    const data = query.data ?? null;
    const title = t('adoption.drill_title', '{kind} · {n} in the organisation', { kind: meta.label, n: fInt(kind.total) });
    return (
        <section aria-label={title} className="flex flex-col gap-4 p-4">
            <div className="min-w-0">
                <h3 className={HEADING}>{title}</h3>
                {scopeLabel && <p className={cx(HINT, 'mt-0.5')}>{scopeLabel}</p>}
            </div>
            <DrillKpis kind={kind} data={data} currency={currency} />
            {query.isLoading && <EmptyInline text={t('adoption.loading', 'Loading…')} />}
            {!query.isLoading && !data && <EmptyInline text={t('adoption.drill_error', 'The items of this kind could not be read.')} boxed />}
            {data && (
                <div className="grid gap-4 [grid-template-columns:minmax(0,1fr)] lg:[grid-template-columns:minmax(0,1fr)_280px]">
                    <ItemsTable data={data} currency={currency} hasSignal={kind.usage != null} />
                    <SidePanels data={data} currency={currency} />
                </div>
            )}
        </section>
    );
}
