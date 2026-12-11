// Organisation settings › Automations › "Check before publishing apps": the least strict policy of
// the check before an App Studio app is published (server: routes/orgAppGoLive.mts). An app can
// only be stricter. Members read it; only an admin of the organisation changes it, and a change
// is audited. It applies at once.

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { SettingsGroup } from '@/components/shared/SettingsList';
import { apiRequest } from '@/api/typedRequest';
import { cx, TEXT_SM } from '@/ui/cx';
import { messageOf } from '@/utils/caughtError';
import { useOrgSettingRead } from './useOrgSettingRead';
import OrgEditorLoad from './OrgEditorLoad';

type Minimum = 'off' | 'warn' | 'block';
interface OrgGoLive { minimum: Minimum | null; updatedAt: string | null; updatedBy: string | null }

const KEY = 'GET /api/org-app-golive/{orgId}' as const;

function words(t: TranslateFn): Array<[string, string]> {
    return [
        ['', t('studio_tests.org_golive_none', 'No minimum')],
        ['off', t('studio_tests.golive_policy_off', 'Off')],
        ['warn', t('studio_tests.golive_policy_warn', 'Warn')],
        ['block', t('studio_tests.golive_policy_block', 'Block')],
    ];
}

function MinimumPicker({ orgId, server }: { orgId: string; server: OrgGoLive }) {
    const { t } = useTranslation();
    const client = useQueryClient();
    const [problem, setProblem] = useState<string | null>(null);
    const save = useMutation({
        mutationFn: async (minimum: Minimum | null) => (await apiRequest('PUT /api/org-app-golive/{orgId}', { params: { orgId }, body: { minimum } })).json(),
        onSuccess: () => { setProblem(null); void client.invalidateQueries({ queryKey: ['orgAdmin', 'setting', KEY, orgId] }); },
        onError: (e) => setProblem(messageOf(e, t('studio_tests.org_golive_save_failed', 'Could not save the minimum.'))),
    });
    return (
        <div className="space-y-2">
            <select
                aria-label={t('studio_tests.org_golive_title', 'Check before publishing apps')}
                value={server.minimum ?? ''}
                disabled={save.isPending}
                onChange={(e) => save.mutate((e.target.value || null) as Minimum | null)}
                className={cx('rounded-md border px-2 py-1 border-[var(--border-default)] bg-transparent text-[var(--text-primary)]', TEXT_SM)}
            >
                {words(t).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            <div className={cx('flex min-h-5 items-center gap-2', TEXT_SM)}>
                {save.isSuccess && !problem ? <span role="status" className="text-[var(--ui-text-muted)]">{t('studio_tests.org_golive_saved', 'Saved')}</span> : null}
                {problem ? <span role="alert" className="text-[var(--ui-danger)]">{problem}</span> : null}
            </div>
        </div>
    );
}

export default function OrgAppGoLiveEditor({ orgId }: { orgId: string | null | undefined }) {
    const { t } = useTranslation();
    const { server, loading, loadError, refetch } = useOrgSettingRead<OrgGoLive>(KEY, orgId);
    if (!orgId) return null;
    return (
        <div data-testid="org-app-golive">
            <SettingsGroup
                title={t('studio_tests.org_golive_title', 'Check before publishing apps')}
                description={t('studio_tests.org_golive_desc', 'The least strict check policy an app of this organisation can have. An app can only be stricter.')}
            >
                <OrgEditorLoad loading={loading && !server} error={loadError} onRetry={() => { void refetch(); }}>
                    {server ? <MinimumPicker key={orgId} orgId={orgId} server={server} /> : null}
                </OrgEditorLoad>
            </SettingsGroup>
        </div>
    );
}
