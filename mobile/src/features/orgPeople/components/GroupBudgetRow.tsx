/** The AI budget every member of a group gets per month (self-hosted): the web's GroupSettings budget, edited in a sheet. */

import React from 'react';

import { useTranslation } from '@/core/i18n';

import { BudgetRow } from './BudgetRow';
import { useUpdateGroup } from '../hooks/groupMutations';
import type { OrgGroup } from '../model/types';

export function GroupBudgetRow({ group }: { group: OrgGroup }) {
    const t = useTranslation();
    const update = useUpdateGroup();
    return (
        <BudgetRow
            testID="group-budget"
            label={t('admin_org.group_modal_cost_limit', 'AI budget per member per month (€)')}
            hint={t('admin_org.group_modal_cost_limit_hint', "Every member of this group gets this amount for themselves; it is not shared between them. A member's own budget takes precedence. Leave empty for no limit.")}
            value={group.perUserCostLimit}
            onSave={async (value) => {
                await update.mutateAsync({ id: group.id, patch: { perUserCostLimit: value } });
            }}
        />
    );
}
