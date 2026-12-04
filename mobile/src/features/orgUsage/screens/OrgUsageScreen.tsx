/**
 * Usage & Monitoring for the organisation — the phone's UsageSection: one range
 * for the whole dashboard and the report tabs Overview, Adoption, Spend and
 * Quality. Every tab but the Overview needs the `advanced_usage_monitoring`
 * licence feature; like the web, a plan without it only gets the Overview (and
 * never a flash of the others while the entitlements load: a pending gate hides
 * them too). A tile that opens another tab (or one of its views) remounts it
 * so its view is seeded again.
 *
 * The guardrail and integration reports moved to the Privacy Shield's
 * "What happened" tab on the web, and live there on the phone too.
 */

import React, { useCallback, useState } from 'react';

import { useGate } from '@/core/access';
import { useTranslation } from '@/core/i18n';
import { useOrgContext } from '@/features/org';
import { Screen, ScreenHeader, TabBar, type TabBarItem } from '@/shared/ui';

import { AdminOnly } from '../components/AdminOnly';
import { AdoptionPane } from '../components/AdoptionPane';
import { OverviewPane } from '../components/OverviewPane';
import { QualityPane } from '../components/QualityPane';
import { RangePills } from '../components/RangePills';
import { SpendPane } from '../components/SpendPane';
import { useUsageFacts } from '../hooks/useUsageFacts';
import type { RangePreset } from '../model/range';
import { activeTab, visibleTabs, type ReportTabId } from '../model/tabs';

interface Nav {
    tab: ReportTabId;
    sub?: string;
    /** Changes whenever a tile opens a view, so the tab remounts and seeds it again. */
    nonce: number;
}

function Dashboard() {
    const t = useTranslation();
    const advanced = useGate({ license: 'advanced_usage_monitoring' }).visible;
    const [range, setRange] = useState<RangePreset>('30d');
    const [nav, setNav] = useState<Nav>({ tab: 'overview', nonce: 0 });
    const facts = useUsageFacts(range);
    // Re-tapping the active tab keeps its state; only another tab, or a view a tile names, remounts.
    const openTab = useCallback(
        (tab: ReportTabId, sub?: string) => setNav((n) => (tab === n.tab && sub === undefined ? n : { tab, sub, nonce: n.nonce + 1 })),
        [],
    );
    const tabs: TabBarItem<ReportTabId>[] = visibleTabs(advanced).map((tab) => ({ id: tab.id, label: t(tab.labelKey, tab.labelFallback), icon: tab.icon }));
    const active = activeTab(nav.tab, advanced);
    const props = { range, facts, advanced, onOpenTab: openTab };
    return (
        <Screen edges={['top']} inset>
            <ScreenHeader title={t('usage.title', 'Usage & Monitoring')} subtitle={t('usage.subtitle', 'Track AI consumption across your organisation')} />
            <RangePills value={range} onChange={setRange} />
            {tabs.length > 1 ? <TabBar items={tabs} value={active} onChange={(id) => openTab(id)} testID="usage-tabs" /> : null}
            {active === 'overview' ? <OverviewPane {...props} /> : null}
            {active === 'adoption' ? <AdoptionPane key={nav.nonce} {...props} initialSub={nav.sub} /> : null}
            {active === 'spend' ? <SpendPane key={nav.nonce} {...props} initialSub={nav.sub} /> : null}
            {active === 'quality' ? <QualityPane key={nav.nonce} {...props} initialSub={nav.sub} /> : null}
        </Screen>
    );
}

export function OrgUsageScreen() {
    const { orgId, isOrgAdmin } = useOrgContext();
    if (!orgId || !isOrgAdmin) return <AdminOnly />;
    return <Dashboard />;
}
