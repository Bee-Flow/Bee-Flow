import type { NewAppBody } from '../studioAppsApi';
import type { TranslateFn } from '@/hooks/useTranslation';

export interface ScreenSource {
    id: string;
    name: string;
    kind: 'app' | 'model';
    linked?: boolean;
    aiLookupEligible?: boolean;
}

export type BuildMethod = 'auto' | 'visual' | 'code';
export type Direction = 'free' | NonNullable<NewAppBody['designPreset']>;

export function directions(t: TranslateFn, screen: boolean) {
    return [
        { id: 'free', title: screen ? t('studio_workspace.style_match', 'Match this app') : t('studio_workspace.style_free', 'Let AI design it') },
        { id: 'cloud', title: t('studio_workspace.style_cloud', 'Light workspace') },
        { id: 'midnight', title: t('studio_workspace.style_midnight', 'Dark console') },
        { id: 'paper', title: t('studio_workspace.style_paper', 'Editorial') },
    ] as const;
}

function implementation(t: TranslateFn, method: BuildMethod, screen: boolean, canCode: boolean) {
    if (method === 'visual') return t('studio_visual.brief_standard', 'Use only standard Bee Flow components and actions.');
    if (!canCode) return '';
    if (method === 'auto') return screen
        ? t('studio_visual.brief_auto_screen', 'Use standard or custom parts as needed. Make each part editable on this screen.')
        : t('studio_visual.brief_auto', 'Start on the blank home screen. Use standard or custom parts as needed. Keep each part editable.');
    return screen
        ? t('studio_visual.brief_custom_screen', 'Create this screen with reusable custom controls. Let me edit each part separately.')
        : t('studio_visual.brief_custom', 'Start on the blank home screen. Build the app with reusable custom controls. Let me edit each part separately.');
}

/** Only a stable table reference is supplied to the builder. No field labels or row samples. */
export function prepareBrief(t: TranslateFn, request: string, direction: Direction, source: ScreenSource | undefined, { method, canCode }: { method: BuildMethod; canCode: boolean }) {
    const intro = source ? t('studio_visual.brief_screen', 'Add a screen for the selected table. Keep the existing screens and permissions.')
        : t('studio_workspace.brief_app', 'Build this app in Bee Flow Studio.');
    const sourceInfo = source ? { sentIntro: t('studio_workspace.brief_screen', 'Build one screen using table {id}. Preserve existing screens and permissions.', { id: source.id }) } : {};
    const look = direction === 'free'
        ? source ? t('studio_workspace.brief_match', 'Match this app or choose an original design if blank.')
            : t('studio_workspace.brief_free', 'Choose a distinctive layout, typography, colour and visualisations for this workflow.')
        : source ? t('studio_workspace.brief_inspire', 'Take inspiration from {preset} without changing other screens.', { preset: direction })
            : t('studio_workspace.brief_preset', 'Start from the {preset} preset. Adapt the layout, typography and visual details to this workflow.', { preset: direction });
    const first = direction !== 'free' && source
        ? t('studio_workspace.brief_first', 'If the app is blank, apply the {preset} preset to it.', { preset: direction }) : '';
    const data = source?.kind === 'model' || source?.linked ? t('studio_visual.brief_read', 'Keep this table read-only.') : '';
    const finish = t('studio_visual.brief_result', 'Keep temporary choices on the screen. Connect data and actions where needed. Respect access permissions. Check the controls, phone layout and empty states.');
    const instructions = [look, first, implementation(t, method, !!source, canCode), data, finish].filter(Boolean);
    return { intro, ...sourceInfo, request: request.trim(), instructions, method, direction };
}

export type PreparedBrief = ReturnType<typeof prepareBrief>;

/** Reassemble the visible settings with the author's edited request on send. */
export function briefText(brief: PreparedBrief, request = brief.request) {
    return [brief.sentIntro || brief.intro, request.trim(), brief.instructions.join(' ')].join('\n\n');
}

export function starterIdeas(t: TranslateFn, source?: ScreenSource) {
    if (source) return [
        [t('studio_workspace.screen_dashboard', 'Dashboard'), t('studio_workspace.screen_dashboard_text', 'Show the most useful totals and a clear visual breakdown, with a searchable table of the underlying records.')],
        [t('studio_workspace.screen_worklist', 'Worklist'), t('studio_workspace.screen_worklist_text', 'Create a searchable, sortable worklist with filters and a detail view of the selected record.')],
        ...(source.kind === 'app' && !source.linked ? [[t('studio_workspace.screen_intake', 'Data entry'), t('studio_workspace.screen_intake_text', 'Add a validated form to create a record, a clear success message and a list of recent records.')]] : []),
        ...(source.kind === 'app' && source.aiLookupEligible ? [[t('studio_workspace.screen_summary', 'AI summary'), t('studio_workspace.screen_summary_text', 'Add a button to summarise this table with a Bee Flow AI action. Allow it to search only this table within the viewer’s access. Run it only on click. Display the result and handle missing data or errors.')]] : []),
    ];
    return [
        [t('studio_workspace.idea_sales', 'Sales'), t('studio_workspace.idea_sales_text', 'Build a CRM for a sales team with companies, contacts and opportunities. Show the pipeline, expected revenue and next follow-ups. Let the team update a deal.')],
        [t('studio_workspace.idea_requests', 'Service desk'), t('studio_workspace.idea_requests_text', 'Help a service desk prioritise incoming requests. Include a request form, assignment to a colleague, status changes and a queue of unresolved requests.')],
        [t('studio_workspace.idea_leads', 'Management'), t('studio_workspace.idea_leads_text', 'Design a management report with monthly trends, targets and a drill-down to underlying records. Ask me which source to connect before loading any data.')],
    ];
}
