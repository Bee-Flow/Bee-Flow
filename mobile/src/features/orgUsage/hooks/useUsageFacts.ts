/**
 * What every tab needs to know before it draws a figure: the plan's currency,
 * whether this is the redacted customer view (cloud, not the operator: marked
 * up cost, no counts), and whether token figures may be shown at all —
 * self-hosted always, cloud only for the operator, and never before the
 * summary loads, so a count cannot flash for a customer.
 */

import { useOrgContext } from '@/features/org';

import { useSpendPlan, useUsageOverview } from './queries';
import { currencySym } from '../model/format';
import type { RangePreset } from '../model/range';

export function useUsageFacts(range: RangePreset) {
    const { orgId, isSelfHosted } = useOrgContext();
    const overview = useUsageOverview(range, true);
    const plan = useSpendPlan(orgId);
    const isCustomerView = overview.data?.totals.customerView ?? false;
    return {
        overview,
        plan: plan.data ?? null,
        currency: currencySym(plan.data?.currency),
        isCustomerView,
        showTokens: isSelfHosted || (overview.data != null && !isCustomerView),
    };
}

export type UsageFacts = ReturnType<typeof useUsageFacts>;
