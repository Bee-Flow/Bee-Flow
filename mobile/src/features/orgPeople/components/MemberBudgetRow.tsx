/** A member's monthly AI budget (self-hosted): the web's OrgMemberRow budget, edited in a sheet. */

import React from 'react';

import { useTranslation } from '@/core/i18n';

import { BudgetRow } from './BudgetRow';
import { useUpdateMember } from '../hooks/memberMutations';
import type { Member } from '../model/types';

export function MemberBudgetRow({ member }: { member: Member }) {
    const t = useTranslation();
    const update = useUpdateMember();
    return (
        <BudgetRow
            testID="member-budget"
            label={t('admin_org.user_modal_cost_limit', 'Monthly AI budget (€)')}
            hint={t('admin_org.user_modal_cost_limit_hint', "Leave empty to use the budget of the user's groups (the highest one applies), or no limit if none of them has one.")}
            suffix="/mo"
            value={member.monthlyCostLimit}
            onSave={async (value) => {
                await update.mutateAsync({ id: member.id, patch: { monthlyCostLimit: value } });
            }}
        />
    );
}
