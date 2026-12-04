import { AlertCircle, Check, Lock } from 'lucide-react';
import { useMemo, useState } from 'react';
import { editablePermissionsForRole, permissionsForRole } from '@/config/orgRoles';
import { translatePermission } from '@/config/permissionCopy';
import { useTranslation } from '@/hooks/useTranslation';
import { errorMessage } from '@/utils/caughtError';
import type { OrgRolePermissions } from './useOrgDirectory';
import { errorBody, RefusedError } from '@/api/mutate';
import { useAdminOrgScope } from '@/api/adminOrgScope';
import { apiRequest } from '@/api/typedRequest';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { Checkbox } from '@/ui/fields';

/** A bordered list of the editor (what the role may use, what it fixes). */
const LIST_BOX = 'overflow-hidden rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)]';
/** The tinted head of such a list. */
const LIST_HEAD = 'flex items-center gap-2 bg-[var(--ui-bg-subtle)] px-3 py-2';
/** The quiet label in that head: sentence case, medium, subtle. */
const LIST_LABEL = cx('font-medium text-[var(--ui-text-subtle)]', TEXT_XS);

interface RolePermissionEditorProps {
    role: { id: string; color: string };
    mapping: OrgRolePermissions[];
    editablePermissions?: string[];
    canEdit: boolean;
    onSaved: (roleId: string, permissions: string[]) => void;
}

/**
 * The expanded panel under one Organisation Role: what it may use, and — for an
 * org admin — which of those the organisation switches on or off.
 *
 * Two lists, deliberately not one. The top half is the organisation's to
 * decide (Notebooks, the Studio sections, Approvals, Forms); the bottom half is
 * what the role IS — manage users, the admin pages, the compliance surfaces —
 * and is fixed by the install. Mixing them behind identical toggles would
 * promise control this screen does not have: the server drops anything outside
 * its editable set, so a toggle that silently reverts is worse than a row that
 * never moved. Which half a permission lands in comes from the server
 * (`editablePermissions`), never from a list kept here.
 *
 * Saving is per role and sends the FULL editable choice, not a delta, so two
 * admins editing different roles cannot interleave into a state neither picked.
 */
const RolePermissionEditor = ({ role, mapping, editablePermissions, canEdit, onSaved }: RolePermissionEditorProps) => {
    const { t } = useTranslation();
    // The organisation an AdminOrgScopeProvider names (the dashboard's choice), else the caller's own.
    const scopeOrgId = useAdminOrgScope();
    const [draft, setDraft] = useState<string[] | null>(null);   // null = untouched, mirrors `mapping`
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | undefined>('');

    const rows = useMemo(
        () => editablePermissionsForRole(role.id, mapping, editablePermissions).map((p) => translatePermission(t, p)),
        [role.id, mapping, editablePermissions, t],
    );
    // Is the top half rendered at all? Decided before the bottom half, because
    // it changes what the bottom half is FOR.
    const editorRows = rows.length > 0 && canEdit;
    // With the editor on screen: only what it cannot change, so nothing is
    // listed twice. Without it: everything the role grants — a viewer who
    // cannot edit still needs the whole answer to "what can a Member do", and
    // showing them the leftovers would under-report the role exactly the way
    // the old hand-written list did.
    const fixed = useMemo(() => {
        const all = permissionsForRole(role.id, mapping).map((p) => translatePermission(t, p));
        if (!editorRows) return all;
        const editable = new Set(editablePermissions || []);
        return all.filter((p) => !editable.has(p.id));
    }, [role.id, mapping, editablePermissions, editorRows, t]);

    const current = draft ?? rows.filter((r) => r.granted).map((r) => r.id);
    const granted = new Set(current);
    const saved = rows.filter((r) => r.granted).map((r) => r.id);
    const dirty = draft !== null
        && (draft.length !== saved.length || draft.some((id) => !saved.includes(id)));

    const toggle = (id: string) => {
        setError('');
        setDraft(granted.has(id) ? current.filter((x) => x !== id) : [...current, id]);
    };

    const save = async () => {
        setSaving(true);
        setError('');
        try {
            let res: Response;
            try {
                res = await apiRequest('PUT /auth/org-roles/{roleId}', {
                    params: { roleId: role.id },
                    query: { orgId: scopeOrgId || undefined },
                    body: { permissions: current },
                });
            } catch (err) {
                if (!(err instanceof RefusedError)) throw err;
                const body = errorBody(err) ?? null;
                throw new Error(body?.error || t('admin.org_roles_save_failed', 'Could not save this role.'));
            }
            const body = await res.json().catch(() => null);
            // The server sanitises and returns what it actually stored, so the
            // screen shows the saved truth rather than what was clicked.
            onSaved(role.id, body?.permissions || current);
            setDraft(null);
        } catch (e) {
            setError(errorMessage(e));
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="ml-14 space-y-3 px-5 pb-4 pt-0">
            {editorRows && (
                <div className={LIST_BOX}>
                    <div className={cx(LIST_HEAD, 'min-h-10 justify-between')}>
                        <span className={LIST_LABEL}>
                            {t('admin.org_roles_editable', 'What this role may use')}
                        </span>
                        {dirty && (
                            <div className="flex items-center gap-1.5">
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => { setDraft(null); setError(''); }}
                                    disabled={saving}
                                >
                                    {t('admin.sec_cancel', 'Cancel')}
                                </Button>
                                <Button
                                    variant="primary"
                                    size="sm"
                                    onClick={save}
                                    busy={saving}
                                    data-testid={`role-save-${role.id}`}
                                >
                                    {t('admin.org_roles_save', 'Save')}
                                </Button>
                            </div>
                        )}
                    </div>
                    <div className="divide-y divide-[var(--ui-border)]">
                        {rows.map((p) => {
                            const on = granted.has(p.id);
                            return (
                                <label
                                    key={p.id}
                                    className="flex cursor-pointer items-start gap-3 px-3 py-2.5 transition-colors hover:bg-[var(--ui-bg-hover)]"
                                >
                                    <Checkbox
                                        checked={on}
                                        onChange={() => toggle(p.id)}
                                        disabled={saving}
                                        data-testid={`role-perm-${role.id}-${p.id}`}
                                        className="mt-0.5"
                                    />
                                    <div>
                                        <div className={cx(on ? 'font-medium text-[var(--ui-text)]' : 'text-[var(--ui-text-muted)]', TEXT_MD)}>
                                            {p.label}
                                        </div>
                                        {p.desc && <div className={cx('mt-0.5 text-[var(--ui-text-muted)]', TEXT_SM)}>{p.desc}</div>}
                                    </div>
                                </label>
                            );
                        })}
                    </div>
                    {error && (
                        <div className={cx('flex items-start gap-2 border-t border-[var(--ui-border)] px-3 py-2 text-[var(--ui-danger)]', TEXT_SM)}>
                            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                            <span>{error}</span>
                        </div>
                    )}
                </div>
            )}

            {(fixed.length > 0 || !editorRows) && (
                <div className={LIST_BOX}>
                    <div className={LIST_HEAD}>
                        <Lock className="size-3 text-[var(--ui-text-subtle)]" aria-hidden="true" />
                        <span className={LIST_LABEL}>
                            {editorRows
                                ? t('admin.org_roles_fixed', 'Fixed by this role')
                                : t('admin.org_roles_permissions', 'Permissions')}
                        </span>
                    </div>
                    <div className="divide-y divide-[var(--ui-border)]">
                        {fixed.length === 0 && (
                            <div className={cx('px-3 py-2.5 text-[var(--ui-text-muted)]', TEXT_SM)}>
                                {t('admin.org_roles_none', 'No permissions could be read for this role.')}
                            </div>
                        )}
                        {fixed.map((p) => (
                            <div key={p.id} className="flex items-start gap-2 px-3 py-2.5">
                                <Check className="mt-0.5 size-4 shrink-0 text-[var(--ui-success)]" aria-hidden="true" />
                                <div>
                                    <div className={cx('font-medium text-[var(--ui-text)]', TEXT_MD)}>{p.label}</div>
                                    {p.desc && <div className={cx('mt-0.5 text-[var(--ui-text-muted)]', TEXT_SM)}>{p.desc}</div>}
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
};

export default RolePermissionEditor;
