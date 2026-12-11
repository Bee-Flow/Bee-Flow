import { useId } from 'react';
import { Check, Send, Link2, AlertCircle } from 'lucide-react';
import { useAdminOrgScope } from '@/api/adminOrgScope';
import { useOrgRolesCatalog } from '@/api/queries/orgRoles';
import { ORG_ROLES } from '@/config/orgRoles';
import { useTranslation } from '@/hooks/useTranslation';
import type { OrgInvitations } from '../useOrgInvitations';
import { ALERT_ERROR, ALERT_SUCCESS } from '@/components/shared/adminUi';
import { Button } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_SM } from '@/ui/cx';
import { Select, TextField } from '@/ui/fields';

type InviteFormProps = Pick<OrgInvitations,
    'inviteEmail' | 'setInviteEmail' | 'inviteRole' | 'setInviteRole'
    | 'sendingInvite' | 'inviteResult' | 'handleSendInvite'>;

/** A field's label: 13 px, medium, muted, above the control. */
const FIELD_LABEL = cx('mb-1 block font-medium text-[var(--ui-text-muted)]', TEXT_SM);

/** A text link inside the outcome box. */
const RESULT_LINK = cx('mt-1 flex items-center gap-1 rounded-[var(--ui-radius-sm)] font-medium text-[var(--ui-text)] underline-offset-2 hover:underline', FOCUS_RING);

/** The role options of an invitation: the built-in roles and the organisation's custom ones. */
function InviteRoleOptions() {
    const { t } = useTranslation();
    const { catalog } = useOrgRolesCatalog(useAdminOrgScope());
    const custom = catalog.roles.filter(r => r.custom);
    return (
        <>
            <option value="user">{t('admin_org.users_user', 'User')}</option>
            {ORG_ROLES.map(r => (
                <option key={r.id} value={r.id}>{r.name}</option>
            ))}
            {custom.length > 0 && (
                <optgroup label={t('admin_role_pick.custom_roles', 'Custom roles')}>
                    {custom.map(r => <option key={r.id} value={r.id}>{r.label || t('admin_role_pick.custom_unnamed', 'Custom role')}</option>)}
                </optgroup>
            )}
        </>
    );
}

/** E-mail + role, and the outcome of the last invite (with its fallbacks). */
export default function InviteForm({
    inviteEmail, setInviteEmail, inviteRole, setInviteRole,
    sendingInvite, inviteResult, handleSendInvite,
}: InviteFormProps) {
    const { t } = useTranslation();
    const emailId = useId();
    const roleId = useId();
    return (
        <div className="px-5 py-4">
            <div className="flex flex-wrap items-end gap-3">
                <div className="min-w-[12rem] flex-1">
                    <label htmlFor={emailId} className={FIELD_LABEL}>{t('admin_org.users_email_address', 'Email Address')}</label>
                    <TextField
                        id={emailId}
                        type="email"
                        value={inviteEmail}
                        onChange={e => setInviteEmail(e.target.value)}
                        onKeyDown={e => e.key === 'Enter' && handleSendInvite()}
                        className="w-full"
                        placeholder="colleague@example.com"
                        autoFocus
                    />
                </div>
                <div className="w-40">
                    <label htmlFor={roleId} className={FIELD_LABEL}>{t('admin_org.users_role', 'Role')}</label>
                    <Select
                        id={roleId}
                        value={inviteRole}
                        onChange={e => setInviteRole(e.target.value)}
                        wrapperClassName="w-full"
                    >
                        <InviteRoleOptions />
                    </Select>
                </div>
                <Button variant="primary" icon={Send} busy={sendingInvite} onClick={handleSendInvite} disabled={!inviteEmail.trim()}>
                    {t('admin_org.users_send', 'Send')}
                </Button>
            </div>
            {inviteResult && (
                <div className={`mt-3 ${inviteResult.success ? ALERT_SUCCESS : ALERT_ERROR}`} role={inviteResult.success ? 'status' : 'alert'}>
                    {inviteResult.success ? <Check className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> : <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />}
                    <div>
                        <span>{inviteResult.message}</span>
                        {inviteResult.inviteUrl && (
                            <button
                                type="button"
                                onClick={() => { navigator.clipboard.writeText(inviteResult.inviteUrl as string); }}
                                className={RESULT_LINK}
                            >
                                <Link2 className="size-4" aria-hidden="true" />
                                {t('admin_org.users_copy_invite', 'Copy invite link')}
                            </button>
                        )}
                        {/* BFSF-251: seat cap → direct upgrade path, no dead end */}
                        {inviteResult.upgradeLink && (
                            <a
                                href="/app/admin/organisation/license"
                                className={RESULT_LINK}
                            >
                                {t('agent_wizard.view_plans', 'View plans & upgrade')}
                            </a>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}
