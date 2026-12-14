import { useMemo, useState } from 'react';
import { Bot, KeyRound, Search, X } from 'lucide-react';
import Modal from '@/components/shared/Modal';
import { useTranslation } from '@/hooks/useTranslation';
import {
    ROLES, useAutomationShares, useSaveShares, useTransferOwner,
    type Principal, type Share, type ShareRole, type TransferResult,
} from '@/api/queries/automation/people';
import PrincipalPicker, { PrincipalAvatar, principalDetail } from './PrincipalPicker';
import { Choice, LINK_BTN, PRIMARY_BTN, SECONDARY_BTN, SELECT } from './settingsUi';

type T = ReturnType<typeof useTranslation>['t'];

function roleLabel(role: ShareRole, t: T): string {
    if (role === 'edit') return t('automations.sharing.role_edit', 'Can edit');
    if (role === 'view') return t('automations.sharing.role_view', 'Can view');
    return t('automations.sharing.role_run', 'Can start');
}

function roleHint(role: ShareRole, t: T): string {
    if (role === 'edit') return t('automation_library.edit_hint', 'Change steps, start runs and switch the automation on or off.');
    if (role === 'view') return t('automation_library.view_hint', 'View the steps and run history. Private results stay hidden.');
    return t('automation_agent_calls.role_run_hint', 'Start it, for example by asking an agent that uses it');
}

/** The licence gate's refusal in words; otherwise the server's own sentence, else a generic one. */
export function sharingErrorText(e: { status?: number; code?: string | null; serverMessage?: string | null }, t: T): string {
    if (e.code === 'feature_locked' || e.code === 'feature_disabled') {
        return t('automations.sharing.locked', 'Sharing with colleagues is not part of your plan.');
    }
    if (e.code === 'shares_changed' || e.code === 'automation_changed') {
        return t('automation_library.shares_changed', 'Another change was saved first. Review the refreshed list and try again.');
    }
    if (e.serverMessage) return e.serverMessage;
    if (e.status === 403) return t('automations.sharing.owner_only', 'Only the owner can change who has access.');
    return t('automations.sharing.save_failed', 'Could not save who has access. Try again.');
}

function loadingText(loading: boolean, t: T): string {
    return loading ? t('automations.people.loading', 'Loading people…') : '';
}

const keyOf = (s: { principalType?: string; type?: string; principalId?: string; id?: string }) =>
    `${s.principalType || s.type}:${s.principalId || s.id}`;

/**
 * "Who can do what with <automation>" (artboard 5e-5): add a person or group
 * with a role, change or remove roles, and hand the automation over. Every change
 * saves right away; "Done" only closes.
 */
interface SharingDialogProps {
    open: boolean;
    onClose: () => void;
    automationId: string;
    title: string;
    /** The viewer may change who has access (the owner, or an org admin). */
    isMine: boolean;
    /** The viewer IS the owner (not an admin acting for them): "(you)". */
    youOwn?: boolean;
    /** definition.runPolicy.connections is 'caller': a run someone else starts uses their own connections. */
    callerMode?: boolean;
    /** Change whose account mail and files go out from (the owner only; absent = read-only). */
    onConnections?: (next: 'owner' | 'caller') => void;
    /** The agents that may start it (bound to it), by name. */
    agentNames?: string[];
    /** The plan allows adding people (removing is always allowed). */
    canAdd?: boolean;
    /** The automation changed hands; carries the row as the caller now sees it. */
    onTransferred?: (result: TransferResult) => void;
}

function useAccessChanges({ automationId, open, isMine, onTransferred }: SharingDialogProps) {
    const shares = useAutomationShares(automationId, { enabled: open });
    const revision = shares.data?.sharesRevision;
    const save = useSaveShares(automationId);
    const [transferring, setTransferring] = useState(false);
    const [transferNote, setTransferNote] = useState<string | null>(null);
    const transfer = useTransferOwner(automationId, result => {
        setTransferring(false);
        setTransferNote(result.warnings[0] || null);
        onTransferred?.(result);
    });
    const list = useMemo(() => shares.data?.shares || [], [shares.data]);
    const owner = shares.data?.owner;
    const taken = useMemo(() => {
        const keys = new Set(list.map(keyOf));
        if (owner) keys.add(`user:${owner.userId}`);
        return keys;
    }, [list, owner]);
    const editors = list.filter(s => !s.missing && s.principalType === 'user' && s.role === 'edit');
    const canManage = isMine && !!owner && !shares.isError && shares.data?.canManage !== false && !transfer.isSuccess;
    const busy = save.isPending || transfer.isPending || shares.isFetching;
    const error = save.error || transfer.error;

    const saveList = (next: Share[]) => {
        if (!canManage || busy) return;
        transfer.reset();
        save.mutate({ shares: next, revision });
    };
    const add = (p: Principal, role: ShareRole) => saveList([...list, {
        principalType: p.type, principalId: p.id, name: p.name, memberCount: p.memberCount, role,
    }]);
    const setRole = (s: Share, role: ShareRole | '') => saveList(role
        ? list.map(x => (keyOf(x) === keyOf(s) ? { ...x, role } : x))
        : list.filter(x => keyOf(x) !== keyOf(s)));

    const handOver = (userId: string) => {
        if (!canManage || busy) return;
        save.reset();
        transfer.mutate({ userId, revision });
    };
    return {
        list, owner, taken, editors, add, setRole, canManage, busy, error, handOver,
        transferring, setTransferring, transferNote, loading: shares.isLoading, transferred: transfer.isSuccess,
    };
}

export default function SharingDialog(props: SharingDialogProps) {
    const { open, onClose, automationId, title, isMine, youOwn, callerMode, onConnections, agentNames = [], canAdd = true } = props;
    const { t } = useTranslation();
    const {
        list, owner, taken, editors, add, setRole, canManage, busy, error, handOver,
        transferring, setTransferring, transferNote, loading, transferred,
    } = useAccessChanges(props);
    const you = !transferred && (youOwn ?? isMine);
    const ownerLabel = owner ? owner.name : loadingText(loading, t);
    const heading = t('automations.sharing.dialog_title', 'Who can do what with "{title}"', { title });
    return (
        <Modal open={open} onClose={onClose} size="auto" className="w-full max-w-[680px]" label={heading} variant="bare">
            <div className="rounded-[14px] bg-[var(--bg-card)] shadow-xl text-xs text-[var(--text-primary)] flex flex-col max-h-[90vh] overflow-hidden">
                <div className="px-[18px] py-3.5 flex items-center gap-2 border-b border-[var(--border-default)]">
                    <h2 className="min-w-0 font-semibold text-[15px] truncate" title={heading}>{heading}</h2>
                    <button type="button" onClick={onClose} aria-label={t('common.close', 'Close')} className="ml-auto p-2 rounded hover:bg-[var(--bg-tertiary)] text-[var(--text-secondary)]">
                        <X className="w-[15px] h-[15px]" aria-hidden />
                    </button>
                </div>
                <div className="@container/share px-5 py-4 flex flex-col gap-4 overflow-y-auto">
                    {canManage && canAdd && (
                        <fieldset disabled={busy} className="min-w-0">
                            <AddRow automationId={automationId} taken={taken} onAdd={add} />
                        </fieldset>
                    )}
                    <AccessList
                        rows={list} editable={canManage} busy={busy} canAdd={canAdd} onRole={setRole}
                        owner={<OwnerRow name={owner?.name} label={ownerLabel} you={you} />}
                    />

                    <RoleCards />
                    <ViaAgentLine agentNames={agentNames} />
                    <SendsFromRow ownerName={owner?.name} you={you} callerMode={!!callerMode} onChange={canManage ? onConnections : undefined} />
                    {canManage && (
                        <OwnerHandover
                            open={transferring}
                            onToggle={() => setTransferring(v => !v)}
                            editors={editors}
                            busy={busy}
                            onTransfer={handOver}
                        />
                    )}
                </div>
                <div className="px-5 py-3 border-t border-[var(--border-default)] flex gap-3 items-center justify-between">
                    <SaveMessage busy={busy} error={error} note={transferNote} />
                    <button type="button" onClick={onClose} disabled={busy} className={PRIMARY_BTN}>{t('automations.sharing.done', 'Done')}</button>
                </div>
            </div>
        </Modal>
    );
}

function SaveMessage({ busy, error, note }: {
    busy: boolean; error: Parameters<typeof sharingErrorText>[0] | null; note: string | null;
}) {
    const { t } = useTranslation();
    if (error) return <p role="alert" className="text-[var(--error-ink)]">{sharingErrorText(error, t)}</p>;
    return (
        <span role="status" className="text-[var(--text-secondary)]">
            {note || (busy
                ? t('automation_library.updating_access', 'Updating access…')
                : t('automation_library.access_current', 'Changes to access take effect immediately.'))}
        </span>
    );
}

function AccessList({ rows, editable, busy, onRole, owner, canAdd }: {
    rows: Share[]; canAdd: boolean; editable: boolean; busy: boolean; onRole: (s: Share, role: ShareRole | '') => void; owner: React.ReactNode;
}) {
    const { t } = useTranslation();
    const [query, setQuery] = useState('');
    const filter = rows.length > 8;
    const text = filter ? query.trim().toLowerCase() : '';
    const visible = text ? rows.filter(s => s.name.toLowerCase().includes(text) || roleLabel(s.role, t).toLowerCase().includes(text)) : rows;
    const label = t('automations.sharing.list', 'People with access');
    const search = t('automation_library.filter_access', 'Filter by name or role');
    return (
        <div className="shrink-0 overflow-hidden rounded-xl border border-[var(--border-default)]">
            {filter && (
                <label className="flex items-center gap-2 border-b border-[var(--border-default)] px-3 py-2.5 text-[var(--text-secondary)] focus-within:bg-[var(--bg-secondary)]">
                    <Search size={15} aria-hidden />
                    <input type="search" value={query} placeholder={search} aria-label={search}
                        onChange={e => setQuery(e.target.value)} className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--text-primary)]" />
                    <span role="status" className="tabular-nums">{visible.length} / {rows.length}</span>
                </label>
            )}
            <ul className="max-h-[min(34vh,320px)] overflow-y-auto" aria-label={label} aria-busy={busy}>
                {owner}
                {visible.map(s => (
                    <ShareRow key={keyOf(s)} share={s} editable={editable} canAdd={canAdd} busy={busy} onRole={role => onRole(s, role)} />
                ))}
                {text && !visible.length && (
                    <li className="border-t border-[var(--border-default)] p-3 text-[var(--text-secondary)]">
                        {t('automation_library.no_grants', 'No access entries match this filter.')}
                    </li>
                )}
            </ul>
        </div>
    );
}

function OwnerRow({ name, label, you }: { name?: string; label: string; you: boolean }) {
    const { t } = useTranslation();
    return (
        <li className="flex items-center gap-2.5 px-3 py-[9px]">
            <PrincipalAvatar principal={{ type: 'user', name: name || '?' }} />
            <div className="font-medium min-w-0 truncate">
                {label}
                {you && <span className="text-[var(--text-tertiary)]"> {t('automations.sharing.you', '(you)')}</span>}
            </div>
            <span className="ml-auto text-[var(--text-secondary)]">{t('automations.sharing.role_owner', 'Owner')}</span>
        </li>
    );
}

/** Search field + the role the new person or group gets. */
function AddRow({ automationId, taken, onAdd }: { automationId: string; taken: Set<string>; onAdd: (p: Principal, role: ShareRole) => void }) {
    const { t } = useTranslation();
    const [role, setRole] = useState<ShareRole>('run');
    return (
        <div className="flex gap-2">
            <PrincipalPicker automationId={automationId} onPick={(p) => onAdd(p, role)} exclude={taken} />
            <select
                aria-label={t('automations.sharing.new_role', 'Role for the new person or group')}
                value={role}
                onChange={(e) => setRole(e.target.value as ShareRole)}
                className={`${SELECT} py-[7px]`}
            >
                {ROLES.map(r => <option key={r} value={r}>{roleLabel(r, t)}</option>)}
            </select>
        </div>
    );
}

function ShareRow({ share, editable, busy, onRole, canAdd }: { share: Share; canAdd: boolean; editable: boolean; busy: boolean; onRole: (role: ShareRole | '') => void }) {
    const { t } = useTranslation();
    return (
        <li className="flex items-center gap-2.5 px-3 py-2 border-t border-[var(--border-default)]">
            <PrincipalAvatar principal={{ type: share.principalType, name: share.name }} />
            <div className="min-w-0" title={share.name}>
                <div className="text-[13px] font-medium truncate">{share.name}</div>
                <div className="text-[var(--text-tertiary)] truncate">{principalDetail({ type: share.principalType, memberCount: share.memberCount }, t)}</div>
            </div>
            {editable ? (
                <select
                    aria-label={t('automations.sharing.role_of', 'Role of {name}', { name: share.name })}
                    value={share.role}
                    // One change at a time: each save sends the whole list.
                    disabled={busy}
                    onChange={(e) => onRole(e.target.value as ShareRole | '')}
                    className={`${SELECT} ml-auto`}
                >
                    {ROLES.filter(r => canAdd || share.role === 'edit' || share.role === r)
                        .map(r => <option key={r} value={r}>{roleLabel(r, t)}</option>)}
                    <option value="">{t('automations.sharing.remove', 'Remove access')}</option>
                </select>
            ) : (
                <span className="ml-auto text-[var(--text-secondary)]">{roleLabel(share.role, t)}</span>
            )}
        </li>
    );
}

function RoleCards() {
    const { t } = useTranslation();
    return (
        <div className="grid grid-cols-1 @[480px]/share:grid-cols-3 gap-2">
            {ROLES.map(r => (
                <div key={r} className="p-2.5 rounded-[10px] bg-[var(--bg-secondary)]">
                    <div className="font-semibold">{roleLabel(r, t)}</div>
                    <div className="text-[var(--text-secondary)] leading-[15px] mt-0.5">{roleHint(r, t)}</div>
                </div>
            ))}
        </div>
    );
}

/** "Everyone who can use <agent> can also start it by asking the agent." */
function ViaAgentLine({ agentNames }: { agentNames: string[] }) {
    const { t } = useTranslation();
    if (agentNames.length === 0) return null;
    return (
        <p className="flex items-center gap-1.5 text-[var(--text-secondary)]" data-testid="sharing-via-agent">
            <Bot className="w-[13px] h-[13px] shrink-0" aria-hidden />
            {t('automation_agent_calls.via_agent', 'Everyone who can use {agents} can also start it by asking the agent.', { agents: agentNames.join(', ') })}
        </p>
    );
}

/** "Make someone else the owner", a link of its own, unfolding the hand-over. */
function OwnerHandover({ open, onToggle, editors, busy, onTransfer }: { open: boolean; onToggle: () => void; editors: Share[]; busy: boolean; onTransfer: (userId: string) => void }) {
    const { t } = useTranslation();
    return (
        <>
            <button type="button" disabled={busy} onClick={onToggle} aria-expanded={open} className={`${LINK_BTN} self-start text-[var(--text-secondary)]`}>
                {t('automation_agent_calls.make_owner', 'Make someone else the owner')}
            </button>
            {open && <TransferOwner editors={editors} busy={busy} onTransfer={onTransfer} />}
        </>
    );
}

/**
 * "Mail and files go out from: the colleague who asks / me": whose connections
 * a run started by someone else uses (definition.runPolicy.connections). The
 * one place this is decided; it tells the truth for both answers.
 */
function SendsFromRow({ ownerName, you, callerMode, onChange }: { ownerName?: string; you: boolean; callerMode: boolean; onChange?: (next: 'owner' | 'caller') => void }) {
    const { t } = useTranslation();
    const label = t('automation_agent_calls.sends_from', 'Mail and files go out from');
    const ownerLabel = you
        ? t('automation_agent_calls.sends_from_me', 'Me')
        : t('automation_agent_calls.sends_from_owner', '{name} (owner)', { name: ownerName || t('automations.sharing.role_owner', 'Owner') });
    const callerLabel = t('automation_agent_calls.sends_from_caller', 'The colleague who asks');
    const hint = callerMode
        ? t('automation_agent_calls.sends_from_caller_hint', 'Each person\'s own Outlook, Google or Nextcloud. Someone who has not connected it yet is asked to connect first. Scheduled and automatic runs use the owner\'s.')
        : t('automation_agent_calls.sends_from_owner_hint', 'The owner\'s connections, also when a colleague or an agent starts it. Someone who can edit can add steps that read and send with them.');
    return (
        <div className="flex flex-col gap-1.5 px-3 py-[9px] rounded-lg border border-[var(--border-default)]" data-testid="sharing-sends-from">
            <div className="flex items-center gap-2 flex-wrap">
                <KeyRound className="w-[13px] h-[13px] text-[var(--text-secondary)]" aria-hidden />
                <span className="font-medium">{label}</span>
                {onChange ? (
                    <Choice
                        label={label}
                        value={callerMode ? 'caller' : 'owner'}
                        onChange={onChange}
                        options={[{ value: 'caller', label: callerLabel }, { value: 'owner', label: ownerLabel }]}
                    />
                ) : (
                    <span className="px-2 py-0.5 rounded-md bg-[var(--bg-secondary)] font-medium">{callerMode ? callerLabel : ownerLabel}</span>
                )}
            </div>
            <p className="text-[var(--text-secondary)] leading-4" data-testid="sharing-sends-from-hint">{hint}</p>
        </div>
    );
}

/**
 * Hand the automation to someone who can already edit it. Steps then run as that
 * person: their connections and their access, so this is said before it happens.
 */
function TransferOwner({ editors, busy, onTransfer }: { editors: Share[]; busy: boolean; onTransfer: (userId: string) => void }) {
    const { t } = useTranslation();
    const [userId, setUserId] = useState('');
    if (!editors.length) {
        return (
            <p className="px-3 py-2 rounded-lg bg-[var(--bg-secondary)] text-[var(--text-secondary)]">
                {t('automations.sharing.transfer_none', 'Give someone "Can edit" first. Then you can make them the owner, and steps run as them.')}
            </p>
        );
    }
    return (
        <div className="flex flex-col gap-2 px-3 py-2.5 rounded-lg bg-[var(--bg-secondary)]">
            <p className="text-[var(--text-secondary)]">
                {t('automations.sharing.transfer_hint', 'From the next run, steps use the new owner\'s connections and access.')}
            </p>
            <div className="flex gap-2 items-center">
                <select
                    aria-label={t('automations.sharing.transfer_to', 'New owner')}
                    value={userId}
                    onChange={(e) => setUserId(e.target.value)}
                    className={`${SELECT} flex-1 min-w-0`}
                >
                    <option value="">{t('automations.sharing.transfer_pick', 'Choose the new owner…')}</option>
                    {editors.map(s => <option key={s.principalId} value={s.principalId}>{s.name}</option>)}
                </select>
                <button type="button" disabled={busy || !editors.some(editor => editor.principalId === userId)} onClick={() => onTransfer(userId)} className={SECONDARY_BTN}>
                    {t('automations.sharing.transfer', 'Make owner')}
                </button>
            </div>
        </div>
    );
}
