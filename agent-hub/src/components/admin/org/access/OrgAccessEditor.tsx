import { Lock } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getIntegrationIcon } from '@/config/integrationIcons';
import { useTranslation } from '@/hooks/useTranslation';
import { messageOf } from '@/utils/caughtError';
import { ACCESS_KIND_SECTIONS, notSetUpOnServer } from './accessTypes';
import type { AccessCapability, AccessData, AccessMessage } from './accessTypes';
import { AccessStatus, CapabilityGroup, CapabilityRow, CategorisedRows } from './AccessParts';
import { ApiError } from '@/api/mutate';
import { apiRequest, apiUrl } from '@/api/typedRequest';
import { useAccessRead } from '@/api/queries/accessEditorRead';
import { useGroupAccessRead } from '@/api/queries/orgAdminReads';
import { SettingRow, SettingsGroup, SettingsList } from '@/components/shared/SettingsList';
import Spinner from '@/components/shared/Spinner';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { Switch } from '@/ui/fields';

/** A text link inside a note line: an inline button with the dialect's focus ring. */
const INLINE_LINK = cx('rounded-[var(--ui-radius-sm)] font-medium text-[var(--ui-text)] underline underline-offset-2', FOCUS_RING);

/**
 * OrgAccessEditor — the super-admin "Organisation access" menu: which
 * capabilities (within the plan/license ceiling) this organisation MAY use.
 * It is NOT a grant — it's the upper bound the org-admin distributes within.
 * Anything not allowed here shows locked in the org-admin's Grants matrix.
 *
 * `unrestricted` = the org may use everything its ceiling allows (the default).
 * Switch it off to pick a subset. Super-admin only.
 */

const SAVE_DEBOUNCE_MS = 450;

interface OrgAccessEditorProps {
    orgId: string;
    onChanged?: () => void;
    /** One organisation on the server: while it may use everything, the menu folds to one line with "Restrict…". */
    foldWhenUnrestricted?: boolean;
    /** Open "Who gets it" for a capability that reaches nobody yet. */
    onGiveOut?: () => void;
}

/** Who a capability reaches in the organisation now: everyone, some groups, or nobody yet. */
type Reach = { kind: 'everyone' } | { kind: 'groups'; count: number } | { kind: 'nobody' };

function reachOf(capId: string, grants: AccessData | null | undefined): Reach | null {
    if (!grants) return null;
    if ((grants.everyone || []).includes(capId)) return { kind: 'everyone' };
    const count = (grants.groups || []).filter(g => (g.granted || []).includes(capId)).length;
    return count > 0 ? { kind: 'groups', count } : { kind: 'nobody' };
}

/** The muted line under an allowed capability: who has it, with "Give it out" when nobody does yet. */
function ReachNote({ reach, onGiveOut }: { reach: Reach; onGiveOut?: () => void }) {
    const { t } = useTranslation();
    let text: string;
    if (reach.kind === 'everyone') text = t('admin_access.reach_everyone', 'On for everyone');
    else if (reach.kind === 'groups') text = reach.count === 1 ? t('admin_access.reach_one_group', 'On for 1 group') : t('admin_access.reach_groups', 'On for {count} groups', { count: reach.count });
    else text = t('admin_access.reach_nobody', 'Allowed, given to nobody yet');
    return (
        <p className={cx('m-0 flex flex-wrap items-center gap-x-2 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid="access-reach">
            <span>{text}</span>
            {reach.kind === 'nobody' && onGiveOut && (
                <button type="button" className={INLINE_LINK} onClick={(e) => { e.stopPropagation(); onGiveOut(); }}>
                    {t('admin_access.give_out', 'Give it out')}
                </button>
            )}
        </p>
    );
}

/** The folded menu of the only organisation on the server: one line, and "Restrict…" to open the switches. */
function FoldedAccess({ onRestrict }: { onRestrict: () => void }) {
    const { t } = useTranslation();
    return (
        <SettingsGroup title={t('admin_org.ceiling_org_access_title', 'Organisation access')}>
            <p className={cx('m-0 flex flex-wrap items-center gap-x-2 text-[var(--ui-text-muted)]', TEXT_MD)} data-testid="org-access-folded">
                <span>{t('admin_access.single_org_unrestricted', 'This organisation may use everything the licence includes.')}</span>
                <button type="button" className={INLINE_LINK} onClick={onRestrict}>
                    {t('admin_access.restrict', 'Restrict…')}
                </button>
            </p>
        </SettingsGroup>
    );
}

type AvailabilityPayload = { unrestricted: true } | { available: string[] };

/** The debounced PUT of the organisation's menu; a failed save reloads it, so the screen never shows what the server does not hold. */
function useDebouncedSave(orgId: string, { onChanged, setMessage, reload }: {
    onChanged?: () => void; setMessage: (m: AccessMessage) => void; reload: () => unknown;
}) {
    const { t } = useTranslation();
    const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(() => () => { if (saveTimer.current) clearTimeout(saveTimer.current); }, []);
    return useCallback((payload: AvailabilityPayload) => {
        if (saveTimer.current) clearTimeout(saveTimer.current);
        saveTimer.current = setTimeout(async () => {
            try {
                try {
                    await apiRequest('PUT /auth/organizations/{orgId}/org-availability', { params: { orgId }, body: payload });
                } catch (err) {
                    if (!(err instanceof ApiError)) throw err;
                    throw new Error(t('admin_org.access_matrix_save_failed', 'Save failed'));
                }
                setMessage({ type: 'ok', text: t('admin_org.access_matrix_saved', 'Saved') });
                onChanged?.();
            } catch (e) { setMessage({ type: 'error', text: messageOf(e, t('admin_org.access_matrix_save_failed', 'Save failed')) }); void reload(); }
        }, SAVE_DEBOUNCE_MS);
    }, [orgId, onChanged, setMessage, reload, t]);
}

export default function OrgAccessEditor({ orgId, onChanged, foldWhenUnrestricted = false, onGiveOut }: OrgAccessEditorProps) {
    const { t } = useTranslation();
    const [unfolded, setUnfolded] = useState(false);
    // Who has what now, so each allowed row can say whom it reaches (the Grants matrix's own read).
    const grants = useGroupAccessRead<AccessData>(
        apiUrl('GET /auth/organizations/{orgId}/group-access', { params: { orgId } }),
        (status) => t('admin_org.access_matrix_failed_load_status', 'Failed to load ({status})', { status }),
        t('admin_org.access_matrix_failed_load', 'Failed to load'),
    ).data;
    const [available, setAvailable] = useState<Set<string>>(() => new Set());
    const [unrestricted, setUnrestricted] = useState(true);
    const [message, setMessage] = useState<AccessMessage | null>(null);
    const { data = null, isFetching: loading, refetch } = useAccessRead<AccessData>(
        'orgAvailability', apiUrl('GET /auth/organizations/{orgId}/org-availability', { params: { orgId } }), setMessage);
    const save = useDebouncedSave(orgId, { onChanged, setMessage, reload: refetch });

    // Every answer seeds the switches; a toggle then edits them until the next answer.
    const [seeded, setSeeded] = useState<AccessData | null>(null);
    if (data && data !== seeded) {
        setSeeded(data);
        setUnrestricted(!!data.unrestricted);
        setAvailable(new Set(data.unrestricted ? (data.ceiling || []) : (data.available || [])));
    }

    useEffect(() => { if (!message) return; const timer = setTimeout(() => setMessage(null), 3000); return () => clearTimeout(timer); }, [message]);

    const ceiling = useMemo(() => (data?.ceiling || []), [data]);
    const capsByKind = useMemo(() => {
        const map: Record<string, AccessCapability[]> = { core: [], beta: [], integration: [] };
        for (const c of (data?.capabilities || [])) {
            if (!ceiling.includes(c.id)) continue; // only show what the plan/license allows
            (map[c.kind] || (map[c.kind] = [])).push(c);
        }
        for (const k of Object.keys(map)) map[k].sort((a, b) => (a.category || '').localeCompare(b.category || '') || a.name.localeCompare(b.name));
        return map;
    }, [data, ceiling]);

    const setUnrestrictedMode = (val: boolean) => {
        setUnrestricted(val);
        if (val) {
            setAvailable(new Set(ceiling));
            save({ unrestricted: true });
        } else {
            // Switch to a subset starting from everything currently allowed (no-op
            // until the super-admin removes some), so nothing is lost on toggle.
            const next = new Set(ceiling);
            setAvailable(next);
            save({ available: [...next] });
        }
    };

    const toggle = (capId: string) => {
        if (unrestricted) return;
        const allowing = !available.has(capId);
        setAvailable(prev => {
            const n = new Set(prev);
            n.has(capId) ? n.delete(capId) : n.add(capId);
            save({ available: [...n] });
            return n;
        });
        // Allowed is not given: say so when it reaches nobody yet.
        if (allowing && reachOf(capId, grants)?.kind === 'nobody') {
            setTimeout(() => setMessage({ type: 'ok', text: t('admin_access.allowed_nobody', 'Allowed. Nobody has it yet: give it to All members or a group under Who gets it.') }), SAVE_DEBOUNCE_MS + 50);
        }
    };

    if (loading) return <div className="p-4"><Spinner size="sm" /></div>;
    if (!data) return null;
    if (foldWhenUnrestricted && unrestricted && !unfolded) return <FoldedAccess onRestrict={() => setUnfolded(true)} />;

    const cloud = data.mode === 'cloud';
    const reachNoteFor = (capId: string) => {
        const reach = available.has(capId) ? reachOf(capId, grants) : null;
        return reach ? <ReachNote reach={reach} onGiveOut={onGiveOut} /> : undefined;
    };
    const allowAllLabel = t('admin_org.ceiling_allow_all', 'Allow everything the {ceiling} permits', { ceiling: cloud ? t('admin_org.ceiling_word_plan', 'plan') : t('admin_org.ceiling_word_licence', 'licence') });
    return (
        <SettingsGroup
            title={t('admin_org.ceiling_org_access_title', 'Organisation access')}
            description={t('admin_org.ceiling_org_access_intro', "Which capabilities this organisation may use, within your {ceiling}. Org-admins can only distribute what's allowed here: everything else is locked for them.", { ceiling: cloud ? t('admin_org.ceiling_word_plan_long', 'subscription plan') : t('admin_org.ceiling_word_licence', 'licence') })}
            actions={<AccessStatus message={message} />}
        >
            <SettingsList>
                <SettingRow
                    label={allowAllLabel}
                    hint={t('admin_org.ceiling_allow_all_hint', 'Turn off to restrict this organisation to a subset.')}
                >
                    <div className="flex @[40rem]/srow:justify-end">
                        <Switch checked={unrestricted} onChange={setUnrestrictedMode} label={allowAllLabel} />
                    </div>
                </SettingRow>
            </SettingsList>

            {ACCESS_KIND_SECTIONS.map(section => {
                const caps = capsByKind[section.kind] || [];
                if (caps.length === 0) return null;
                const SectionIcon = section.icon;
                const row = (cap: AccessCapability) => (
                    <CapabilityRow
                        key={cap.id}
                        cap={cap}
                        icon={cap.kind === 'integration' ? getIntegrationIcon(cap.id) : <SectionIcon className="size-4" />}
                        notSetUp={notSetUpOnServer(data, cap.id)}
                        note={reachNoteFor(cap.id)}
                        onActivate={unrestricted ? undefined : () => toggle(cap.id)}
                        trailing={unrestricted
                            ? <Lock className="size-4 text-[var(--ui-text-subtle)]" aria-hidden="true" />
                            : <Switch checked={available.has(cap.id)} label={cap.name} onChange={() => toggle(cap.id)} />}
                    />
                );
                const integrations = section.kind === 'integration';
                return (
                    <CapabilityGroup key={section.kind} section={section} dimmed={unrestricted} listed={!integrations}>
                        {integrations ? <CategorisedRows caps={caps} renderRow={row} /> : caps.map(row)}
                    </CapabilityGroup>
                );
            })}
        </SettingsGroup>
    );
}
