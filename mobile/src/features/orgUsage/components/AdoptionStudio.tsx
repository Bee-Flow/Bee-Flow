/**
 * Studio adoption (the web's StudioTable): one row per kind the organisation
 * has, how many exist, are published and who built them, how many people use
 * them and what their AI costs. A kind nothing records the use of says "no
 * signal" instead of a zero.
 */

import React, { useState } from 'react';

import { useTranslation } from '@/core/i18n';
import { FilterPills, Group, ListRow, NoteRow, Text } from '@/shared/ui';

import { DeltaBadge } from './DeltaBadge';
import type { AdoptionKind } from '../model/adoptionTypes';
import { fInt, fMoney } from '../model/format';
import { KIND_GROUP, kindLabel, usageNoun } from '../model/kinds';

type GroupFilter = 'all' | 'build' | 'ai' | 'bundle';

function KindRow({ kind, currency }: { kind: AdoptionKind; currency: string }) {
    const t = useTranslation();
    const noSignal = t('adoption.studio_no_signal', 'no signal');
    const noun = kind.usage ? usageNoun(kind.usage.label, t) : null;
    const facts = [
        `${t('adoption.studio_col_total', 'In org')} ${fInt(kind.total)}`,
        `${t('adoption.studio_col_published', 'Published')} ${fInt(kind.published)}`,
        `${t('adoption.studio_col_makers', 'Makers')} ${fInt(kind.makers)}`,
        kind.usage ? `${t('adoption.studio_col_people', 'People using')} ${fInt(kind.usage.people)}` : noSignal,
        kind.usage ? `${t('adoption.studio_col_uses', 'Uses')} ${fInt(kind.usage.events)} ${noun}` : null,
        kind.cost == null ? null : `${t('adoption.studio_col_cost', 'AI cost')} ${fMoney(kind.cost, currency)}`,
    ].filter(Boolean);
    return (
        <ListRow
            testID={`studio-${kind.kind}`}
            title={kindLabel(kind.kind, t)}
            subtitle={facts.join(' · ')}
            trailing={<DeltaBadge delta={kind.deltaPct} unit="pct" />}
            wrapTitle
        />
    );
}

export function AdoptionStudio({ kinds, currency }: { kinds: readonly AdoptionKind[]; currency: string }) {
    const t = useTranslation();
    const [group, setGroup] = useState<GroupFilter>('all');
    const present = kinds.filter((k) => k.total > 0);
    const shown = present.filter((k) => group === 'all' || KIND_GROUP[k.kind] === group);
    return (
        <>
            <FilterPills
                value={group}
                onChange={setGroup}
                scroll
                testID="studio-filter"
                options={[
                    { value: 'all', label: t('adoption.studio_filter_all_kinds', 'All kinds'), count: present.length },
                    { value: 'build', label: t('adoption.studio_filter_build', 'Build') },
                    { value: 'ai', label: t('adoption.studio_filter_ai', 'AI') },
                    { value: 'bundle', label: t('adoption.studio_filter_bundle', 'Bundle') },
                ]}
            />
            <Group
                footer={`${t('adoption.studio_people_note', 'People using: distinct members who ran, opened or chatted with something of this kind in the period (a machine run counts for the person who started it).')} ${t('adoption.studio_no_signal_note', 'No signal: nothing records use of this kind yet; the count and the makers are still exact.')}`}
            >
                {shown.length === 0 ? (
                    <NoteRow>
                        <Text variant="caption" tone="tertiary">{t('adoption.studio_empty', 'Nothing built in Studio yet.')}</Text>
                    </NoteRow>
                ) : null}
                {shown.map((kind) => (
                    <KindRow key={kind.kind} kind={kind} currency={currency} />
                ))}
            </Group>
        </>
    );
}
