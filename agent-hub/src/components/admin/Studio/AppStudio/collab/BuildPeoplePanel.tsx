import { Hammer, Loader2, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import toast from '@/components/shared/Toast';
import useConfirm from '@/components/shared/useConfirm';
import { collabApi } from './collabApi';
import type { BuildPerson } from './collabApi';
import WaitingChanges from './WaitingChanges';
import useBuilders, { BUILDERS_KEY } from './useBuilders';
import type { AppDefinition } from '../inspector/appDefinition';
import { errorText } from './errorText';
import type { NamedObjects } from './partText';

/**
 * Who builds the app next to its owner, and the changes of theirs that wait for the owner.
 *
 *   Builders            the owner adds and removes people of the organisation; a builder edits
 *                       screens, actions and data and saves them part by part. Someone who cannot
 *                       use the Studio yet is not added: the line under the picker says what an
 *                       administrator gives them first. Removing a builder asks first.
 *   Waiting for owner   a builder's change only the owner may make (code, wider access): one card
 *                       per change with the reasons, confirm or reject for the owner. The list is
 *                       read from the server, so the cards are there again after a reload.
 */

interface DirectoryUser { id: string; displayName?: unknown; username?: unknown; email?: unknown }

export interface BuildPeoplePanelProps {
    appId: string;
    users: DirectoryUser[];
    definition?: AppDefinition | null;
    /** The data model (or its tables), to name a held change of it. */
    tables?: NamedObjects;
}

const NO_PEOPLE: BuildPerson[] = [];

const buttonClass = 'inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium hover:bg-[var(--bg-tertiary)] disabled:opacity-50 border-[var(--border-default)] text-[var(--text-primary)]';

function personName(p: BuildPerson | DirectoryUser | undefined, fallback: string): string {
    const named = (p ?? {}) as { name?: unknown; displayName?: unknown; username?: unknown; email?: unknown };
    return String(named.name || named.displayName || named.username || named.email || fallback);
}

export default function BuildPeoplePanel({ appId, users, definition = null, tables = [] }: BuildPeoplePanelProps) {
    const { t } = useTranslation();
    const builders = useBuilders(appId);
    // The administrator's directory when there is one, else the app's own list of names.
    const known = users.length ? users : (builders.data?.directory ?? []).map((d) => ({ id: d.id, displayName: d.name }));
    const people = builders.data?.people ?? NO_PEOPLE;
    const isOwner = builders.data?.role === 'owner';
    const nameOf = (userId: string | null) => personName(people.find((p) => p.userId === userId) ?? known.find((u) => u.id === userId), userId || t('studio_builders.someone', 'someone else'));

    if (builders.isError) return null;
    return (
        <section className="flex flex-col gap-3" data-testid="build-people">
            <h3 className="inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
                <Hammer className="h-4 w-4 text-[var(--text-tertiary)]" aria-hidden="true" />
                {t('studio_builders.title', 'Builders')}
            </h3>
            <p className="-mt-2 text-xs text-[var(--text-tertiary)]">
                {isOwner
                    ? t('studio_builders.desc', 'Builders change screens, actions and data next to you. A change only you may make (code, wider access) waits for you below.')
                    : t('studio_builders.desc_builder', 'You build this app with its owner. A change only the owner may make (code, wider access, publishing) waits for them below.')}
            </p>
            {builders.isLoading
                ? <Loader2 className="h-4 w-4 animate-spin text-[var(--text-tertiary)]" aria-label={t('studio_builders.loading', 'Loading builders…')} />
                : <BuildersList appId={appId} people={people} users={known} isOwner={isOwner} t={t} />}
            <WaitingChanges appId={appId} isOwner={isOwner} nameOf={nameOf} definition={definition} tables={tables} t={t} />
        </section>
    );
}

interface BuildersListProps { appId: string; people: BuildPerson[]; users: DirectoryUser[]; isOwner: boolean; t: TranslateFn }

/** The owner takes a builder off the app: said in a toast, and the person is told (a notification). */
function useRemoveBuilder(appId: string, people: BuildPerson[], t: TranslateFn, changed: () => unknown) {
    return useMutation({
        mutationFn: (userId: string) => collabApi.removeBuilder(appId, userId),
        onSuccess: (_res, userId) => {
            changed();
            const name = personName(people.find((p) => p.userId === userId), userId);
            toast.success(t('studio_builders.removed_toast', '{name} no longer builds this app. They are told so.', { name }));
        },
        onError: (err) => toast.error(errorText(err, t, t('studio_builders.remove_failed', 'Could not remove this person.'))),
    });
}

function BuildersList({ appId, people, users, isOwner, t }: BuildersListProps) {
    const qc = useQueryClient();
    const [pick, setPick] = useState('');
    // Why the picked person was not added, in place under the picker; picking again clears it.
    const [refusal, setRefusal] = useState('');
    const { confirm, confirmDialog } = useConfirm();
    const changed = () => qc.invalidateQueries({ queryKey: BUILDERS_KEY(appId) });
    const add = useMutation({
        mutationFn: (userId: string) => collabApi.addBuilder(appId, userId),
        onSuccess: (res, userId) => {
            setPick('');
            changed();
            const name = personName(res.builder?.name ? res.builder : users.find((u) => u.id === userId), userId);
            toast.success(t('studio_builders.added_toast', '{name} is now a builder of this app.', { name }));
        },
        onError: (err) => setRefusal(errorText(err, t, t('studio_builders.add_failed', 'Could not add this person.'))),
    });
    const remove = useRemoveBuilder(appId, people, t, changed);
    const candidates = users.filter((u) => !people.some((p) => p.userId === u.id));
    return (
        <>
            <ul className="flex flex-col gap-1" aria-label={t('studio_builders.list', 'People who build this app')}>
                {people.map((p) => (
                    <li key={p.userId} className="flex items-center justify-between gap-3 text-sm">
                        <span className="truncate text-[var(--text-primary)]">{personName(p, p.userId)}</span>
                        <span className="flex items-center gap-2">
                            <span className="text-[11px] text-[var(--text-tertiary)]">
                                {p.role === 'owner' ? t('studio_builders.role_owner', 'Owner') : t('studio_builders.role_builder', 'Builder')}
                            </span>
                            {isOwner && p.role === 'builder' ? (
                                <button
                                    type="button"
                                    onClick={async () => {
                                        const name = personName(p, p.userId);
                                        const ok = await confirm({
                                            title: t('studio_builders.remove_title', 'Remove {name} as builder?', { name }),
                                            description: t('studio_builders.remove_desc', '{name} can no longer change this app. Changes of theirs that wait for you stay in the list.', { name }),
                                            confirmLabel: t('studio_builders.remove_confirm', 'Remove'),
                                            cancelLabel: t('studio_builders.cancel', 'Cancel'),
                                            destructive: true,
                                        });
                                        if (ok) remove.mutate(p.userId);
                                    }}
                                    aria-label={t('studio_builders.remove_aria', 'Remove {name} as builder', { name: personName(p, p.userId) })}
                                    className="rounded p-1 hover:bg-[var(--bg-tertiary)] text-[var(--text-tertiary)]"
                                >
                                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                            ) : null}
                        </span>
                    </li>
                ))}
            </ul>
            {isOwner ? (
                <div className="flex items-center gap-2">
                    <select
                        value={pick}
                        onChange={(e) => { setPick(e.target.value); setRefusal(''); }}
                        aria-label={t('studio_builders.pick_aria', 'Person to add as builder')}
                        className="flex-1 rounded border px-2 py-1 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary-hover)] [background:var(--bg-primary)] [border-color:var(--border-default)] [color:var(--text-primary)]!"
                    >
                        <option value="">{t('studio_builders.pick', 'Choose a person…')}</option>
                        {candidates.map((u) => <option key={u.id} value={u.id}>{personName(u, u.id)}</option>)}
                    </select>
                    <button type="button" onClick={() => { if (pick) add.mutate(pick); }} disabled={!pick || add.isPending} className={buttonClass}>
                        {add.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Plus className="h-3.5 w-3.5" aria-hidden="true" />}
                        {t('studio_builders.add', 'Add builder')}
                    </button>
                </div>
            ) : null}
            {isOwner && refusal ? <p role="alert" className="-mt-1 text-xs text-[var(--text-primary)]">{refusal}</p> : null}
            {confirmDialog}
        </>
    );
}
