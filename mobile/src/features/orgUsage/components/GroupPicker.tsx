/** The Adoption tab's own group filter (the web's GroupSelect): the page's user, agent and model filters do not apply there. */

import React, { useState } from 'react';

import { useTranslation } from '@/core/i18n';
import { Group, OptionRow, SettingRow, Sheet } from '@/shared/ui';

import type { AdoptionGroups } from '../model/adoptionTypes';

export function GroupPicker({
    value,
    onChange,
    options,
    total,
}: {
    value: string;
    onChange: (id: string) => void;
    options: AdoptionGroups | null;
    total: number | null;
}) {
    const t = useTranslation();
    const [open, setOpen] = useState(false);
    const groups = options?.groups ?? [];
    const all = total != null ? t('adoption.group_all_n', 'All groups ({n} members)', { n: total }) : t('adoption.group_all', 'All groups');
    const current = groups.find((g) => g.id === value);
    const pick = (id: string) => {
        onChange(id);
        setOpen(false);
    };
    return (
        <>
            <Group>
                <SettingRow
                    testID="adoption-group"
                    label={t('adoption.group_label', 'Group')}
                    value={current ? `${current.name} (${current.members})` : all}
                    onPress={() => setOpen(true)}
                />
            </Group>
            <Sheet visible={open} onClose={() => setOpen(false)} title={t('adoption.group_label', 'Group')} tall>
                <OptionRow label={all} selected={value === ''} onPress={() => pick('')} testID="adoption-group-all" />
                {groups.map((g) => (
                    <OptionRow
                        key={g.id}
                        label={`${g.name} (${g.members})`}
                        selected={value === g.id}
                        onPress={() => pick(g.id)}
                        testID={`adoption-group-${g.id}`}
                    />
                ))}
            </Sheet>
        </>
    );
}
