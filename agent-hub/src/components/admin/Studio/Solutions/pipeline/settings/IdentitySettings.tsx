import { useState } from 'react';
import { useStageIdentity, type IdentityOptions, type StagePermissions } from '@/api/stageIdentity';
import type { StageKey } from '@/api/stagesApi';
import Button from '@/components/shared/Button';
import { useTranslation } from '@/hooks/useTranslation';

interface Props {
    id: string;
    stage: StageKey;
    onChanged: () => void;
}

type EditorProps = {
    options: IdentityOptions;
    save: ReturnType<typeof useStageIdentity>['mutation']['mutate'];
};

const initial: StagePermissions = { enabled: true, allowHttp: false, allowWebhooks: false, connectionIds: [] };

function AccessList({ options, rights, edit }: {
    options: IdentityOptions;
    rights: StagePermissions;
    edit: (changes: Partial<StagePermissions>) => void;
}) {
    const { t } = useTranslation();
    const { connectionIds, allowHttp, allowWebhooks, enabled } = rights;
    const toggle = (id: string, checked: boolean) => edit({
        connectionIds: checked ? [...connectionIds, id] : connectionIds.filter(c => c !== id),
    });
    return (
        <div className="space-y-2">
            <p className="text-xs text-[var(--text-secondary)]">{t('stage_identity.scope', 'Only automations with local steps and the permissions below can run. Personal accounts, AI and other Solution parts require a human owner.')}</p>
            <label className="flex items-center gap-2">
                <input type="checkbox" checked={enabled} onChange={e => edit({ enabled: e.target.checked })} />
                {t('stage_identity.enabled', 'Allow runs and resumptions')}
            </label>
            <label className="flex items-center gap-2">
                <input type="checkbox" checked={allowWebhooks} onChange={e => edit({ allowWebhooks: e.target.checked })} />
                {t('stage_identity.webhooks', 'Allow webhooks and callbacks')}
            </label>
            <label className="flex items-center gap-2">
                <input type="checkbox" checked={allowHttp} onChange={e => edit({ allowHttp: e.target.checked, connectionIds: [] })} />
                {t('stage_identity.http', 'Allow outbound HTTP requests')}
            </label>
            {allowHttp && (
                <fieldset className="ml-5 space-y-1">
                    <legend className="text-xs text-[var(--text-secondary)]">{t('stage_identity.grants', 'Shared HTTP connections (up to 50)')}</legend>
                    {!options.connections.length && <p>{t('stage_identity.noConnections', 'No active organisation-wide connections. Only requests without credentials can run.')}</p>}
                    {options.connections.map(({ id, label }) => (
                        <label className="flex items-center gap-2" key={id}>
                            <input type="checkbox" checked={connectionIds.includes(id)}
                                disabled={connectionIds.length >= 50 && !connectionIds.includes(id)}
                                onChange={e => toggle(id, e.target.checked)} />
                            {label}
                        </label>
                    ))}
                </fieldset>
            )}
        </div>
    );
}

function Transfer({ options, save }: EditorProps) {
    const { t } = useTranslation();
    const [editor, select] = useState('');
    const [confirmed, confirm] = useState(false);
    const { ownerId, controllers, versions } = options;
    const next = controllers.find(c => c.id === editor);
    return (
        <div className="space-y-2 border-t border-[var(--border-default)] pt-3">
            <p className="font-medium">{t('stage_identity.transfer', 'Transfer Solution ownership')}</p>
            <p className="text-xs text-[var(--text-secondary)]">{t('stage_identity.eligibility', 'The new owner must be an active, individually assigned editor in Dev and every stage. All stages must use organisation identities.')}</p>
            {options.canTransfer && <label className="flex flex-wrap items-center gap-2">{t('stage_identity.owner', 'New owner')}
                <select className="rounded border border-[var(--border-default)] bg-[var(--bg-primary)] px-2 py-1"
                    value={editor} disabled={!controllers.length} onChange={e => { select(e.target.value); confirm(false); }}>
                    <option value="">{controllers.length ? t('stage_identity.choice', 'Choose an editor') : t('stage_identity.empty', 'No eligible editors')}</option>
                    {controllers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
            </label>}
            {next && <>
                <label className="flex items-center gap-2">
                    <input type="checkbox" checked={confirmed} onChange={e => confirm(e.target.checked)} />
                    {t('stage_identity.transferConfirm', 'I am transferring administration of Dev and all stages to {name}. Execution identities and permissions stay the same.', { name: next.name })}
                </label>
                <Button size="sm" disabled={!confirmed} onClick={() => save({ nextOwner: next.id, ownerId, versions })}>
                    {t('stage_identity.transfer', 'Transfer Solution ownership')}
                </Button>
            </>}
        </div>
    );
}

function Permissions({ options, save }: EditorProps) {
    const { t } = useTranslation();
    const { policy, settingsVersion, selectable, connections } = options;
    const [active, activate] = useState(!!policy);
    const [confirmed, confirm] = useState(false);
    const available = policy?.connectionIds.filter(id => connections.some(c => c.id === id)) ?? [];
    const [rights, setRights] = useState<StagePermissions>(() => ({ ...(policy ?? initial), connectionIds: available }));
    const changed = JSON.stringify(active ? rights : null) !== JSON.stringify(policy);
    if (!selectable && !policy) return <p>{t('stage_identity.fixed', 'The execution identity was fixed at first deployment.')}</p>;
    return (
        <div className="space-y-3">
            {selectable ? (
                <label className="flex items-center gap-2 font-medium">
                    <input type="checkbox" checked={active} onChange={e => { activate(e.target.checked); confirm(false); }} />
                    {t('stage_identity.switch', 'Use an organisation identity for this stage')}
                </label>
            ) : <p>{t('stage_identity.fixed', 'The execution identity was fixed at first deployment.')}</p>}
            {active && <AccessList options={options} rights={rights}
                edit={changes => { setRights({ ...rights, ...changes }); confirm(false); }} />}
            {policy && available.length !== policy.connectionIds.length && <p role="status">{t('stage_identity.unavailable', 'A selected connection is unavailable. Saving removes it.')}</p>}
            {changed && <>
                <label className="flex items-center gap-2">
                    <input type="checkbox" checked={confirmed} onChange={e => confirm(e.target.checked)} />
                    {t('stage_identity.confirm', 'I understand that the identity is fixed after deployment and permission changes affect the next run or resumption.')}
                </label>
                <Button size="sm" disabled={!confirmed} onClick={() => save({ settingsVersion, policy: active ? rights : null })}>
                    {t('stage_identity.save', 'Save permissions')}
                </Button>
            </>}
            {policy && !changed && <Transfer options={options} save={save} />}
        </div>
    );
}

function Editor({ id, stage, onChanged }: Props) {
    const { t } = useTranslation();
    const { options, mutation } = useStageIdentity(id, stage, onChanged);
    const error = options.isError || mutation.isError;
    return (
        <div className="space-y-2 rounded-lg bg-[var(--bg-secondary)] p-3 text-sm text-[var(--text-primary)]">
            {options.isFetching && <p role="status">{t('stage_identity.loading', 'Loading permissions…')}</p>}
            {error && <>
                <p role="alert">{options.isError ? t('stage_identity.failed', 'Could not load permissions for this stage.') : t('stage_identity.changeError', 'No change confirmed. Check the stage, approval rules and connections, then reload permissions.')}</p>
                <Button size="sm" variant="secondary" onClick={() => { mutation.reset(); void options.refetch(); }}>{t('stage_identity.retry', 'Reload permissions')}</Button>
            </>}
            {options.data && !options.isFetching && !options.isError && (
                <fieldset disabled={mutation.isPending || mutation.isError}>
                    <Permissions key={options.dataUpdatedAt} options={options.data} save={mutation.mutate} />
                </fieldset>
            )}
        </div>
    );
}

export default function IdentitySettings({ id, stage, onChanged }: Props) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const [saved, setSaved] = useState(false);
    return (
        <div className="mt-3 space-y-2">
            <Button size="sm" variant="secondary" aria-expanded={open} onClick={() => { setOpen(!open); setSaved(false); }}>
                {open ? t('stage_identity.close', 'Close permissions') : t('stage_identity.open', 'Manage execution permissions')}
            </Button>
            {open && <Editor id={id} stage={stage} onChanged={() => { setOpen(false); setSaved(true); onChanged(); }} />}
            {saved && <p role="status" className="text-sm">{t('stage_identity.saved', 'Changes saved.')}</p>}
        </div>
    );
}
