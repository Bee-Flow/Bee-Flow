import { ArrowDownLeft, Cable, ChartNoAxesCombined, ChartScatter, ChartSpline, Database, Network, Rows3, ScanSearch, Sigma, Waypoints, Workflow, type LucideIcon } from 'lucide-react';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import { useMayDo } from '../collab/buildRights';

interface Props {
    tab: string;
    hasTables: boolean;
    disabled: boolean;
    draft: (message: string) => void;
}

type Idea = [icon: LucideIcon, label: string, text: string];

function ideasFor(tab: string, hasTables: boolean, canSeed: boolean, t: TranslateFn): Idea[] {
    switch (tab) {
        case 'business-rules': return !canSeed ? ideasFor('tables', hasTables, false, t) : [
            [Workflow, t('studio_business_rules.ask_rule', 'Draft a business rule'), t('studio_business_rules.ask_rule_hint', 'Help me define a business rule for an app table. Ask which records it applies to and what should be refused. Save a draft with an allowed example and a refused example. Leave activation to me.')],
            [ScanSearch, t('studio_business_rules.ask_check', 'Review the rules'), t('studio_business_rules.ask_check_hint', 'Explain the active rules and pending changes for this app. Identify missing test cases without changing any rules or records.')],
        ];
        case 'sources': return [
            [Cable, t('studio_workspace.ask_connection', 'Choose a connection'), t('studio_workspace.ask_connection_text', 'Help me connect a source. Ask what I use and explain where to set it up in Bee Flow. Never ask for credentials in the chat.')],
            [Database, t('studio_workspace.ask_refresh', 'Review the latest loads'), t('studio_workspace.ask_refresh_text', 'Explain the latest source loads, including skipped rows and errors. Suggest what to check next. Do not start a new load.')],
        ];
        case 'transform': return [
            [Workflow, t('studio_workspace.ask_clean', 'Plan a cleanup'), t('studio_workspace.ask_clean_text', 'Review the saved transformation steps. Suggest how to handle empty values and duplicates. Show me a preview before changing the model.')],
            [Network, t('studio_workspace.ask_match', 'Find matching columns'), t('studio_workspace.ask_match_text', 'Which columns could I use to join these tables? Explain how to check for duplicate keys and unmatched rows before merging.')],
        ];
        case 'measures': return [
            [Sigma, t('studio_workspace.ask_metric', 'Define a measure'), t('studio_workspace.ask_metric_text', 'Help me define a reusable measure. Ask which number I want, which table to use and what to exclude. Check the calculation.')],
            [ChartNoAxesCombined, t('studio_workspace.ask_compare', 'Compare periods'), t('studio_workspace.ask_compare_text', 'Help me compare a measure with last year. Check which date field and calendar to use and explain how to handle missing months.')],
        ];
        case 'analysis': return [
            [ChartSpline, t('studio_analysis.ask_forecast', 'Build a forecast chart'), t('studio_analysis.ask_forecast_text', 'Add a time series forecast to this screen using a local forecast action. Check the date, amount and gaps, then show actuals, estimates and the historical error. Ask me if the table or period is unclear.')],
            [ChartScatter, t('studio_analysis.ask_predict', 'Create a scenario calculator'), t('studio_analysis.ask_predict_text', 'Build a scenario calculator with a numeric prediction from examples in an app table. Let me enter new values. Show the validation error and warn when inputs are outside the training range. Keep the table unchanged.')],
            [ScanSearch, t('studio_analysis.ask_detect', 'Flag anomalies for review'), t('studio_analysis.ask_detect_text', 'Build a review screen using local anomaly detection. Help me choose a number and a useful comparison group. Show the flagged rows and expected range without changing the source.')],
            [Waypoints, t('studio_analysis.ask_plan', 'Build a planning tool'), t('studio_analysis.ask_plan_text', 'Build an interactive planner using the local optimization action. Ask whether I need a budget, task assignments or a round trip, and which constraints matter. Let me review the proposed plan before any changes.')],
        ];
        case 'variables': return [
            [Workflow, t('studio_workspace.ask_state', 'Keep a filter between screens'), t('studio_workspace.ask_state_text', 'Explain how to keep a selected filter between screens using an app variable. Ask which screens and field to use.')],
        ];
        default: {
            const ideas: Idea[] = hasTables ? [
                [Network, t('studio_workspace.ask_links', 'Check relationships'), t('studio_workspace.ask_links_text', 'Review the table relationships. Explain how each link works and where missing or duplicate keys could affect the results. Do not change any data.')],
            ] : [
                [Database, t('studio_workspace.ask_model', 'Design a data model'), t('studio_workspace.ask_model_text', 'Help me design the tables for this app. Ask what people need to do, then suggest fields, relationships and who should have access.')],
            ];
            if (canSeed) ideas.push([Rows3, t('studio_workspace.ask_samples', 'Start with example data'), t('studio_table.map.empty.example_prompt', 'Make a few example tables for this app, linked where they belong, with some example rows in each.')]);
            return ideas;
        }
    }
}

/** Unlike a build command, these starters always leave the request in the composer for review. */
export default function DataAssistantWelcome({ tab, hasTables, disabled, draft }: Props) {
    const { t } = useTranslation();
    const canSeed = useMayDo('data_manage');
    const canBuild = useMayDo('ai_builder');
    return (
        <div className="flex flex-col gap-4 py-5 text-left">
            <div>
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">{t('studio_workspace.ask_data', 'Work with your data')}</h2>
                <p className="mt-1 text-xs leading-5 text-[var(--text-secondary)]">
                    {t('studio_workspace.ask_data_hint', 'Choose a starting point, edit the request below and send it when ready.')}
                </p>
            </div>
            <div className="grid gap-2">
                {ideasFor(tab, hasTables, canSeed, t).map(([Icon, label, text]) => (
                    <button key={label} type="button" disabled={disabled || !canBuild} onClick={() => draft(text)}
                        className="flex items-center gap-2.5 rounded-xl border border-[var(--ui-border)] px-3 py-2.5 text-left text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] disabled:opacity-60">
                        <Icon size={16} aria-hidden className="shrink-0 text-[var(--type-ai)]" />
                        <span className="flex-1">{label}</span>
                        <ArrowDownLeft size={14} aria-hidden className="shrink-0 text-[var(--text-tertiary)]" />
                    </button>
                ))}
            </div>
        </div>
    );
}
