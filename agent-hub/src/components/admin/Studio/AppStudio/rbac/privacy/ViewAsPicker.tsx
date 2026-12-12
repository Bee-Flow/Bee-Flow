/**
 * View as: choose a role or a person who holds a role in the app, and the access grid shows per table
 * how many rows they read of how many there are, counted by the server with the same rules the app
 * applies when they open it. Only counts and the names of hidden columns come back, never a row. A bar
 * says whose view it is until it is closed.
 */
import { useMemo, useState } from 'react';
import toast from '@/components/shared/Toast';
import { Button } from '@/ui/Button';
import { Select } from '@/ui/fields';
import type { AccessGrid, PrivacyApi, ViewAsAnswer } from '@/api/studioWarehousePrivacy';
import useAppRoles, { useOrgDirectory } from '../useAppRoles';
import useBuilders from '../../collab/useBuilders';
import { refusalText } from '../../warehouse/sourcesModel';
import type { T } from './privacyWords';

const MUTED = 'text-xs text-[var(--text-tertiary)]';

/** The people who hold a role in the app, by name where the directory knows it. */
function useMemberChoices(appId: string): Array<{ id: string; name: string }> {
    const { members } = useAppRoles(appId);
    const directory = useOrgDirectory(!!appId);
    const builders = useBuilders(appId);
    return useMemo(() => {
        const names = new Map<string, string>([
            ...(builders.data?.directory ?? []).map((p): [string, string] => [p.id, p.name]),
            ...directory.users.map((u): [string, string] => [u.id, String(u.displayName || u.username || u.email || u.id)]),
        ]);
        return members.map((m) => String(m.userId || m.user_id || '')).filter(Boolean).map((id) => ({ id, name: names.get(id) ?? id }));
    }, [members, directory.users, builders.data?.directory]);
}

export interface ViewAsPickerProps {
    appId: string;
    api: PrivacyApi;
    grid: AccessGrid;
    t: T;
    answer: { who: string; data: ViewAsAnswer } | null;
    onAnswer: (answer: { who: string; data: ViewAsAnswer } | null) => void;
}

export default function ViewAsPicker({ appId, api, grid, t, answer, onAnswer }: ViewAsPickerProps) {
    const people = useMemberChoices(appId);
    const [choice, setChoice] = useState('');
    const [busy, setBusy] = useState(false);
    const nameOf = (value: string) => (value.startsWith('role:')
        ? grid.roles.find((r) => `role:${r.key}` === value)?.name ?? value.slice(5)
        : people.find((p) => `user:${p.id}` === value)?.name ?? value.slice(5));
    const show = async () => {
        if (!choice) return;
        setBusy(true);
        try {
            const who = choice.startsWith('role:') ? { role: choice.slice(5) } : { userId: choice.slice(5) };
            onAnswer({ who: nameOf(choice), data: await api.viewAs(appId, who) });
        } catch (e) { toast.error(refusalText(e, t)); } finally { setBusy(false); }
    };
    const hidden = (answer?.data.tables ?? []).filter((x) => x.readable && x.hidden.length);
    return (
        <div className="flex flex-col gap-2" data-testid="view-as">
            <div className="flex flex-wrap items-center gap-2">
                <label className="text-xs font-medium text-[var(--text-secondary)]" htmlFor="privacy-view-as">{t('studio_privacy.view_as.label', 'View as')}</label>
                <Select id="privacy-view-as" value={choice} onChange={(e) => setChoice(e.target.value)} wrapperClassName="w-64">
                    <option value="">{t('studio_privacy.view_as.choose', 'Choose a role or a person')}</option>
                    <optgroup label={t('studio_privacy.view_as.roles', 'Roles')}>
                        {grid.roles.map((r) => <option key={r.key} value={`role:${r.key}`}>{r.name}</option>)}
                    </optgroup>
                    {people.length ? (
                        <optgroup label={t('studio_privacy.view_as.people', 'People with a role')}>
                            {people.map((p) => <option key={p.id} value={`user:${p.id}`}>{p.name}</option>)}
                        </optgroup>
                    ) : null}
                </Select>
                <Button size="sm" disabled={!choice} busy={busy} onClick={show}>{t('studio_privacy.view_as.show', 'Show')}</Button>
            </div>
            {answer ? (
                <div className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 border-[var(--border-default)]" role="status" data-testid="view-as-bar">
                    <span className="min-w-0 flex-1 text-sm text-[var(--text-primary)]">
                        {t('studio_privacy.view_as.bar', 'You see what {name} reads: rows counted, never shown.', { name: answer.who })}
                        {!answer.data.member && answer.data.tables.some((x) => x.personal) ? ` ${t('studio_privacy.view_as.personal', 'Some tables depend on who the person is; choose a person to count those.')}` : ''}
                    </span>
                    <Button size="sm" variant="ghost" onClick={() => onAnswer(null)}>{t('studio_privacy.view_as.close', 'Stop viewing as')}</Button>
                </div>
            ) : null}
            {hidden.length ? (
                <ul className={`flex flex-col gap-0.5 ${MUTED}`} data-testid="view-as-hidden">
                    {hidden.map((x) => <li key={x.tableId}>{t('studio_privacy.view_as.hidden', '{table}: {columns} hidden', { table: x.name, columns: x.hidden.join(', ') })}</li>)}
                </ul>
            ) : null}
        </div>
    );
}
