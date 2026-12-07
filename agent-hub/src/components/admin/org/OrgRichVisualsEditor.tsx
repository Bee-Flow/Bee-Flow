// Organisation settings › Conversations › "Rich visuals in chat": whether the AI may draw its own visuals (HTML and
// CSS in a sandboxed frame) and MCP servers may show their own apps in the chat. Off by default; only an admin of
// the organisation switches it, and it applies at once. The frames reach no other host either way.

import { useState } from 'react';
import { useOrgRichVisuals, useSaveOrgRichVisuals, type OrgRichVisuals } from '@/api/queries/orgRichVisuals';
import { useTranslation } from '@/hooks/useTranslation';
import SaveStatus from '@/components/shared/SaveStatus';
import { SettingsGroup, SettingsList } from '@/components/shared/SettingsList';
import { cx, TEXT_SM } from '@/ui/cx';
import { errorStatus } from '@/utils/caughtError';
import OrgEditorLoad from './OrgEditorLoad';
import OrgSwitchRow from './OrgSwitchRow';

function RichVisualsSwitch({ orgId, current }: { orgId: string; current: OrgRichVisuals }) {
    const { t } = useTranslation();
    const save = useSaveOrgRichVisuals(orgId);
    const [problem, setProblem] = useState<'failed' | 'forbidden' | null>(null);
    const [savedAt, setSavedAt] = useState<Date | null>(null);
    const change = (enabled: boolean) => {
        setProblem(null);
        save.mutate(enabled, {
            onSuccess: () => setSavedAt(new Date()),
            onError: (e) => setProblem(errorStatus(e) === 403 ? 'forbidden' : 'failed'),
        });
    };
    return (
        <div className="space-y-3">
            <SettingsList>
                <OrgSwitchRow inList checked={current.enabled} disabled={save.isPending} onChange={change}
                    label={t('rich_visuals.admin.toggle', 'Allow rich visuals in chat')}
                    description={t('rich_visuals.admin.toggle_desc', 'The AI may draw a visual of its own (a designed overview, a diagram, a chart) and MCP servers may show their own app next to their answer. Both run in a closed frame that cannot reach the internet or the rest of Bee Flow.')} />
            </SettingsList>
            <ul className={cx('m-0 list-disc space-y-1 pl-5 text-[var(--ui-text-muted)]', TEXT_SM)}>
                <li>{t('rich_visuals.admin.rule_models', 'Only models above the fast tier draw visuals; smaller models keep the standard cards.')}</li>
                <li>{t('rich_visuals.admin.rule_actions', 'A button in a visual sends a message in the person\'s name only when they click it; an app has to ask before it sends anything.')}</li>
            </ul>
            <div className={cx('flex min-h-5 flex-wrap items-center gap-3', TEXT_SM)}>
                <span className="text-[var(--ui-text-muted)]">{t('admin_org_ai.applies_immediately', 'Applies immediately')}</span>
                <SaveStatus saveState={save.isPending ? 'saving' : 'idle'} lastSavedAt={savedAt} showWhenIdle size={12} />
                {problem === 'failed' && <span role="alert" className="text-[var(--ui-danger)]">{t('rich_visuals.admin.save_failed', 'Could not save this setting. Try again.')}</span>}
                {problem === 'forbidden' && <span role="alert" className="text-[var(--ui-danger)]">{t('rich_visuals.admin.forbidden', 'Only an admin of this organisation can change this.')}</span>}
            </div>
        </div>
    );
}

export default function OrgRichVisualsEditor({ orgId }: { orgId: string | null | undefined }) {
    const { t } = useTranslation();
    const query = useOrgRichVisuals(orgId);
    if (!orgId) return null;
    return (
        <SettingsGroup
            title={t('rich_visuals.admin.title', 'Rich visuals in chat')}
            description={t('rich_visuals.admin.intro', 'Whether the AI and MCP apps may show visuals of their own in conversations.')}
        >
            <div data-testid="org-rich-visuals">
                <OrgEditorLoad
                    loading={query.isPending}
                    error={query.isError ? t('rich_visuals.admin.load_failed', 'Could not load this setting.') : null}
                    onRetry={() => { void query.refetch(); }}
                >
                    {query.data && <RichVisualsSwitch key={orgId} orgId={orgId} current={query.data} />}
                </OrgEditorLoad>
            </div>
        </SettingsGroup>
    );
}
