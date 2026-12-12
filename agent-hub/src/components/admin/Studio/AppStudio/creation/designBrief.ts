import type { TranslateFn } from '@/hooks/useTranslation';

export interface ScreenSource {
    id: string;
    name: string;
    kind: 'app' | 'model';
    linked?: boolean;
}

export type Direction = 'free' | 'cloud' | 'midnight' | 'paper';

export function directions(t: TranslateFn, screen: boolean) {
    return [
        { id: 'free', title: screen ? t('studio_workspace.style_match', 'Match this app') : t('studio_workspace.style_free', 'Let AI design it') },
        { id: 'cloud', title: t('studio_workspace.style_cloud', 'Light workspace') },
        { id: 'midnight', title: t('studio_workspace.style_midnight', 'Dark console') },
        { id: 'paper', title: t('studio_workspace.style_paper', 'Editorial') },
    ] as const;
}

/** Only a stable table reference is supplied to the builder. No field labels or row samples. */
export function briefText(t: TranslateFn, request: string, direction: Direction, source?: ScreenSource) {
    const intro = source ? t('studio_workspace.brief_screen', 'Build one screen in this app using table {id}. Use its existing fields and measures. Keep existing screens and permissions intact.', { id: source.id })
        : t('studio_workspace.brief_app', 'Build this app in Bee Flow Studio.');
    const look = direction === 'free'
        ? source ? t('studio_workspace.brief_match', 'Continue the visual language of this app. If it is blank, choose a distinctive design that fits this workflow.')
            : t('studio_workspace.brief_free', 'Create an original visual identity suited to the people doing this work. Choose the layout, typography, colour and data visualisations.')
        : source ? t('studio_workspace.brief_inspire', 'Use {preset} as inspiration for this screen. Preserve the theme on the other screens.', { preset: direction })
            : t('studio_workspace.brief_preset', 'Start from the {preset} preset. Adapt the layout, typography and visual details to this workflow.', { preset: direction });
    const data = source?.kind === 'model' || source?.linked ? t('studio_workspace.brief_read', 'Use read-only bindings for this table.') : '';
    const finish = t('studio_workspace.brief_finish', 'Use Bee Flow data bindings and role checks. Include working interactions, empty states and a layout for narrow screens. Check the result before finishing.');
    return [intro, request.trim(), [look, data, finish].filter(Boolean).join(' ')].join('\n\n');
}

export function starterIdeas(t: TranslateFn, source?: ScreenSource) {
    if (source) return [
        [t('studio_workspace.screen_dashboard', 'Dashboard'), t('studio_workspace.screen_dashboard_text', 'Show the most useful totals and a clear visual breakdown, with a searchable table of the underlying records.')],
        [t('studio_workspace.screen_worklist', 'Worklist'), t('studio_workspace.screen_worklist_text', 'Create a searchable, sortable worklist with filters and a detail view of the selected record.')],
        ...(source.kind === 'app' && !source.linked ? [[t('studio_workspace.screen_intake', 'Data entry'), t('studio_workspace.screen_intake_text', 'Add a validated form to create a record, a clear success message and a list of recent records.')]] : []),
    ];
    return [
        [t('studio_workspace.idea_sales', 'Sales'), t('studio_workspace.idea_sales_text', 'Build a CRM for a sales team with companies, contacts and opportunities. Show the pipeline, expected revenue and next follow-ups. Let the team update a deal.')],
        [t('studio_workspace.idea_requests', 'Service desk'), t('studio_workspace.idea_requests_text', 'Help a service desk prioritise incoming requests. Include a request form, assignment to a colleague, status changes and a queue of unresolved requests.')],
        [t('studio_workspace.idea_leads', 'Management'), t('studio_workspace.idea_leads_text', 'Design a management report with monthly trends, targets and a drill-down to underlying records. Ask me which source to connect before loading any data.')],
    ];
}
