/**
 * The Adoption tab (the web's AdoptionTab): who uses Bee Flow, what they build
 * in Studio and where the AI spend goes, as a hero plus four views — Studio,
 * People, Groups and Areas. The period comes from the dashboard's range; the
 * tab has its own group filter. Needs `advanced_usage_monitoring` (the routes
 * refuse without it, and the tab is only offered with it).
 */

import React, { useState } from 'react';

import { useTranslation } from '@/core/i18n';
import { Banner, GroupedScroll, ListSkeleton, NoteRow, Text } from '@/shared/ui';

import { AdoptionGroupsList } from './AdoptionGroups';
import { AdoptionHero } from './AdoptionHero';
import { AdoptionPeople } from './AdoptionPeople';
import { AdoptionStudio } from './AdoptionStudio';
import { AreaRows } from './AreaRows';
import { GroupPicker } from './GroupPicker';
import type { TabProps } from './OverviewPane';
import { scopeLabel } from './revealCopy';
import { SubTabs } from './SubTabs';
import { WeeklyAreaChart } from './WeeklyAreaChart';
import { useAdoptionData, type AdoptionData } from '../hooks/useAdoptionData';
import type { RangePreset } from '../model/range';
import { ADOPTION_SUBS, seedSub, type AdoptionSub } from '../model/tabs';

interface ViewProps {
    sub: AdoptionSub;
    d: AdoptionData;
    range: RangePreset;
    groupName: string | undefined;
    currency: string;
    showCalls: boolean;
    reveal: boolean;
    onReveal: (next: boolean) => void;
}

function AdoptionView({ sub, d, range, groupName, currency, showCalls, reveal, onReveal }: ViewProps) {
    const t = useTranslation();
    if (sub === 'studio') return d.studio.data ? <AdoptionStudio kinds={d.studio.data.kinds} currency={currency} /> : null;
    if (sub === 'groups') return d.groups.data ? <AdoptionGroupsList data={d.groups.data} currency={currency} /> : null;
    if (sub === 'areas') {
        return d.areas.data ? (
            <>
                <AreaRows areas={d.areas.data.areas} currency={currency} showCalls={showCalls} />
                <WeeklyAreaChart weeks={d.areas.data.weeks} currency={currency} />
            </>
        ) : null;
    }
    return (
        <AdoptionPeople
            view={d.view}
            loading={d.people.isFetching}
            revealed={reveal}
            auditFailed={d.auditFailed}
            revealedAt={reveal && d.view?.reveal ? d.people.dataUpdatedAt : null}
            scope={scopeLabel(range, t, groupName ?? t('adoption.group_all_lower', 'all groups'))}
            currency={currency}
            showCalls={showCalls}
            hasMore={Boolean(d.people.hasNextPage)}
            onLoadMore={() => void d.people.fetchNextPage()}
            onReveal={() => onReveal(true)}
            onHide={() => onReveal(false)}
        />
    );
}

export function AdoptionPane({ range, facts, initialSub }: TabProps & { initialSub?: string }) {
    const t = useTranslation();
    const [group, setGroup] = useState('');
    const [reveal, setReveal] = useState(false);
    const [sub, setSub] = useState<AdoptionSub>(() => seedSub(ADOPTION_SUBS, initialSub, 'studio'));
    const d = useAdoptionData(range, group, reveal, sub);
    const s = d.summary.data ?? null;
    if (d.summary.isLoading) return <ListSkeleton rows={5} />;
    const showCalls = facts.showTokens && s?.spend.calls != null;
    const descriptions: Record<AdoptionSub, string> = {
        studio: t('adoption.sub_studio_desc', 'Studio: what people build in Bee Flow and whether it gets used.'),
        people: t('adoption.sub_people_desc', 'People: who uses AI, who only signs in and who is dormant. Names stay pseudonymous until revealed.'),
        groups: t('adoption.sub_groups_desc', 'Groups: how each group adopts AI. Small groups are folded into one row.'),
        areas: t('adoption.sub_areas_desc', 'Areas: where the AI spend goes, by area of the product.'),
    };
    return (
        <GroupedScroll refresh={{ refreshing: d.summary.isRefetching, onRefresh: d.refetchAll }}>
            <GroupPicker value={group} onChange={setGroup} options={d.groupOptions.data ?? null} total={group ? null : s?.members.total ?? null} />
            {s === null ? (
                <Banner tone="info">
                    {t('adoption.unavailable', 'The adoption report could not be read. It needs the Monitoring permission and an organisation.')}
                </Banner>
            ) : (
                <>
                    {d.partial ? <Banner tone="warning">{t('adoption.partial', 'Some figures could not be read; the numbers shown leave them out.')}</Banner> : null}
                    <AdoptionHero summary={s} currency={facts.currency} showCalls={showCalls} />
                    <SubTabs
                        value={sub}
                        onChange={setSub}
                        label={t('adoption.sub_label', 'Adoption views')}
                        description={descriptions[sub]}
                        testID="adoption-sub"
                        options={[
                            { value: 'studio', label: t('adoption.sub_studio', 'Studio') },
                            { value: 'people', label: t('adoption.sub_people', 'People') },
                            { value: 'groups', label: t('adoption.sub_groups', 'Groups') },
                            { value: 'areas', label: t('adoption.sub_areas', 'Areas') },
                        ]}
                    />
                    <AdoptionView
                        sub={sub}
                        d={d}
                        range={range}
                        groupName={d.groupOptions.data?.groups.find((g) => g.id === group)?.name}
                        currency={facts.currency}
                        showCalls={showCalls}
                        reveal={reveal}
                        onReveal={setReveal}
                    />
                    <NoteRow>
                        <Text variant="caption" tone="tertiary">
                            {t('adoption.header_note', 'Names are pseudonymous (Member · K7Q2) until you reveal them; a reveal is written to the audit log.')}
                        </Text>
                    </NoteRow>
                </>
            )}
        </GroupedScroll>
    );
}
