// Spend tab of Usage & Monitoring: where the money goes.
//
// A hero with the period's cost, its change, the monthly budget and the cost
// per day, then one table per question under sub-tabs: models, people, agents,
// sources and the AI services billed outside the model table. The cloud
// customer view (no tokens, billed cost, tiers instead of models) keeps its
// own page: see CustomerSpend.

import { useState, type ReactNode } from 'react';
import { useLicenseContext } from '@/components/licensing/LicenseContext';
import { OVERVIEW_COST_ALERT } from '@/config/analyticsConfig';
import { useTranslation } from '@/hooks/useTranslation';
import { AlertBanner } from '../kit';
import { currencySym, formatDateRange } from '../format';
import { fMoney } from '../adoption/format';
import { SubTabs } from '../shell';
import { SummaryGate } from '../overview/adoptionData';
import type { OverviewTabProps, SubscriptionInfo } from '../OverviewTab.types';
import { AgentsTable } from './AgentsTable';
import { ByTierCard } from './ByTierCard';
import { CustomerSpend } from './CustomerSpend';
import { ModelsTable } from './ModelsTable';
import { OtherServicesPanel } from './OtherServicesPanel';
import { PeopleTable } from './PeopleTable';
import { SourcesTable } from './SourcesTable';
import { SpendHero } from './SpendHero';
import { headlineCost, pctChange } from './spendFormat';

type SpendSubTab = 'models' | 'people' | 'agents' | 'sources' | 'services';
const SUB_TABS: SpendSubTab[] = ['models', 'people', 'agents', 'sources', 'services'];

/** The report's filter bar as a host's view reads it (null: not filtered). */
export interface SpendViewFilters {
    user: string | null;
    agent: string | null;
    model: string | null;
    source: string | null;
}

const NO_FILTERS: SpendViewFilters = { user: null, agent: null, model: null, source: null };

/** A view a host adds after the built-in ones (the AI Monitor's conversations). */
export interface SpendExtraView {
    id: string;
    label: string;
    /** The line under the sub-tabs while it is open. */
    description: string;
    /** The view's table, narrowed by the filter bar above it like the built-in ones. */
    render: (filters: SpendViewFilters) => ReactNode;
}

export interface SpendTabProps extends OverviewTabProps {
    /** Sub-tab to open first. */
    initialSubTab?: string;
    /** The organisation the adoption read behind the hero covers (a platform admin's choice). */
    orgId?: string | null;
    /** The figures cover every organisation: the adoption report belongs to one, so the hero shows no change. */
    allOrganisations?: boolean;
    /** Views after the built-in ones, from the host. */
    extraViews?: readonly SpendExtraView[];
    /** The filter bar's values, handed to the host's views (the built-in ones read them through `data`). */
    viewFilters?: SpendViewFilters;
}

const NO_EXTRAS: readonly SpendExtraView[] = [];

function isSubTab(id: string | undefined, extras: readonly SpendExtraView[]): id is string {
    return SUB_TABS.includes(id as SpendSubTab) || extras.some(v => v.id === id);
}

type SpendViewProps = Pick<SpendTabProps, 'data' | 'azureServices' | 'showTokens' | 'tierForModel' | 'modelTiers' | 'setFilterUser' | 'setFilterModel' | 'setFilterSource'> & { currency: string };

/** The open view's table: a built-in one, or the host's own. */
function SpendView({ sub, extra, view, filters }: { sub: string; extra: SpendExtraView | undefined; view: SpendViewProps; filters: SpendViewFilters }) {
    if (extra) return <>{extra.render(filters)}</>;
    if (sub === 'models') {
        return (
            <>
                <ModelsTable {...view} />
                <section className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(300px,100%),1fr))]">
                    <ByTierCard {...view} />
                </section>
            </>
        );
    }
    if (sub === 'people') return <PeopleTable {...view} />;
    if (sub === 'agents') return <AgentsTable {...view} />;
    if (sub === 'sources') return <SourcesTable {...view} />;
    if (sub === 'services') return <OtherServicesPanel azureServices={view.azureServices} currency={view.currency} showTokens={view.showTokens} />;
    return null;
}

function SpendBody(props: SpendTabProps & { deltaPct: number | null }) {
    const { t, resolvedLocale } = useTranslation();
    const { data, subscription, showTokens, azureServices, compare = true, hasFilters = false, rangeParams, deltaPct, initialSubTab } = props;
    const extraViews = props.extraViews ?? NO_EXTRAS;
    const [sub, setSub] = useState<string>(isSubTab(initialSubTab, extraViews) ? initialSubTab : 'models');
    const extra = extraViews.find(v => v.id === sub);
    const currency = currencySym((subscription as SubscriptionInfo | null)?.billing?.plan_currency || 'EUR');
    const cost = headlineCost(data.summary, false);
    const overBudget = cost > OVERVIEW_COST_ALERT;
    const view = { data, azureServices, showTokens, tierForModel: props.tierForModel, modelTiers: props.modelTiers, setFilterUser: props.setFilterUser, setFilterModel: props.setFilterModel, setFilterSource: props.setFilterSource, currency };
    const labels: Record<SpendSubTab, string> = {
        models: t('usage.spend_tab_models', 'Models'),
        people: t('usage.spend_tab_people', 'People'),
        agents: t('usage.spend_tab_agents', 'Agents'),
        sources: t('usage.spend_tab_sources', 'Sources'),
        services: t('usage.spend_tab_services', 'Other services'),
    };
    const descriptions: Record<SpendSubTab, string> = {
        models: t('usage.spend_desc_models', 'Models: what each model cost, and who and what drove it.'),
        people: t('usage.spend_desc_people', 'People: what each member cost and which models they used.'),
        agents: t('usage.spend_desc_agents', 'Agents: which agents drive the usage, and the models behind them.'),
        sources: t('usage.spend_desc_sources', 'Sources: where in the product the usage came from.'),
        services: t('usage.spend_desc_services', 'Other services: AI services billed outside the model table.'),
    };
    return (
        <div className="flex flex-col gap-5">
            {overBudget && (
                <AlertBanner
                    severity={cost > OVERVIEW_COST_ALERT * 2 ? 'red' : 'amber'}
                    title={t('usage.overview.spend_over_budget', 'Spend over budget')}
                    message={t('usage.overview.spend_over_budget_msg', '{cost} spent this period — threshold {threshold}.', { cost: fMoney(cost, currency), threshold: fMoney(OVERVIEW_COST_ALERT, currency) })}
                    ctaLabel={t('usage.overview.review_by_model', 'Review by model')}
                    onCta={() => setSub('models')}
                />
            )}
            <SpendHero
                data={data} subscription={subscription} showTokens={showTokens} currency={currency}
                rangeLabel={formatDateRange(rangeParams.startDate, rangeParams.endDate, resolvedLocale)}
                deltaPct={deltaPct} showDelta={compare && !hasFilters} days={rangeParams.days}
            />
            <SubTabs
                value={sub} onChange={setSub} aria-label={t('usage.spend_views', 'Spend views')}
                options={[...SUB_TABS.map(id => ({ id, label: labels[id] })), ...extraViews.map(v => ({ id: v.id, label: v.label }))]}
                description={extra?.description ?? descriptions[sub as SpendSubTab]}
            />
            <SpendView sub={sub} extra={extra} view={view} filters={props.viewFilters ?? NO_FILTERS} />
            <p className="m-0 text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)]">
                {t('usage.spend_footnote', 'Costs are estimates at list price. Self-hosted models are priced at zero; a model without a name on the call cannot be priced and is listed as "unknown".')}
            </p>
        </div>
    );
}

export default function SpendTab(props: SpendTabProps) {
    const { hasFeature } = useLicenseContext();
    if (props.isCustomerView) {
        return <CustomerSpend data={props.data} subscription={props.subscription} tierForModel={props.tierForModel} modelTiers={props.modelTiers} />;
    }
    return (
        <SummaryGate enabled={hasFeature('advanced_usage_monitoring') && !props.allOrganisations} rangeParams={props.rangeParams} rangePreset={props.rangePreset} orgId={props.orgId}>
            {(summary) => (
                <SpendBody {...props} deltaPct={summary ? pctChange(summary.spend.cost, summary.prev?.cost) : null} />
            )}
        </SummaryGate>
    );
}
