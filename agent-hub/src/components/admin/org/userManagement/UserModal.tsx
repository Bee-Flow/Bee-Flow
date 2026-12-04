import type { Dispatch, ReactNode, SetStateAction } from 'react';
import type { TranslateFn } from '@/hooks/useTranslation';
import Modal from '@/components/shared/Modal';
import { Button } from '@/ui/Button';
import { TextField } from '@/ui/fields';
import PlatformAdminField from './PlatformAdminField';
import ImageLimitsField from '../imageLimits/ImageLimitsField';
import type { AdminGroup, AdminOrganization, UserFormData } from './types';
import PasswordSignInField from './PasswordSignInField';
import { AvatarPicker, FIELD_HINT, FIELD_LABEL, GroupChecklist, LabelledField, OrgAssignment } from './UserModalParts';

export interface UserModalProps {
    open: boolean;
    onClose: () => void;
    showEditUser: boolean;
    userData: UserFormData;
    setUserData: Dispatch<SetStateAction<UserFormData>>;
    showEmojiPicker: boolean;
    setShowEmojiPicker: Dispatch<SetStateAction<boolean>>;
    groups: AdminGroup[];
    organizations: AdminOrganization[];
    isPlatformAdmin: boolean;
    /** Self-hosted server: the monthly AI budget field is shown. */
    isSelfHosted?: boolean;
    /** The signed-in account, to tell editing yourself apart. */
    currentUserId?: string;
    /** The platform role the account had when the form opened ('' for a new account). */
    storedRole?: string;
    /** The server's reason for refusing the platform role change, if it did. */
    platformRoleRefusal?: string | null;
    onSubmitAdd: () => void;
    onSubmitUpdate: () => void;
    onUploadAvatar: (file: File) => void;
    onRemoveAvatar: () => void;
    t: TranslateFn;
}

export default function UserModal({
    open, onClose, showEditUser, userData, setUserData, showEmojiPicker, setShowEmojiPicker,
    groups, organizations, isPlatformAdmin, isSelfHosted = false, currentUserId, storedRole = '', platformRoleRefusal = null,
    onSubmitAdd, onSubmitUpdate, onUploadAvatar, onRemoveAvatar, t,
}: UserModalProps) {
    const canSubmit = showEditUser || (userData.username && userData.displayName && userData.password);
    // Only a platform admin may set or clear the platform role (the server refuses anyone else).
    const platformAdminField = isPlatformAdmin ? (
        <PlatformAdminField
            role={userData.role}
            storedRole={storedRole}
            personName={userData.displayName || userData.username}
            isSelf={showEditUser && !!currentUserId && userData.id === currentUserId}
            refusal={platformRoleRefusal}
            onChange={(role) => setUserData(p => ({ ...p, role }))}
            t={t}
        />
    ) : null;
    return (
        <Modal
            open={open}
            onClose={onClose}
            title={showEditUser ? t('admin.sec_user_edit_title', 'Edit user') : t('admin.sec_user_add_title', 'Add new user')}
            size="md"
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>
                        {t('admin.sec_cancel', 'Cancel')}
                    </Button>
                    <Button
                        variant="primary"
                        // Arrow, not a bare reference: onSubmitUpdate takes no
                        // arguments, and React would hand a bare handler the
                        // click event, which would then be spread into the
                        // request body by handleUpdateUser's `extra` param.
                        onClick={showEditUser ? () => onSubmitUpdate() : onSubmitAdd}
                        disabled={!canSubmit}
                    >
                        {showEditUser ? t('admin.sec_save', 'Save') : t('admin.sec_user_add_submit', 'Add user')}
                    </Button>
                </>
            }
        >
            <UserModalSection t={t} userData={userData} setShowEmojiPicker={setShowEmojiPicker} showEmojiPicker={showEmojiPicker} onUploadAvatar={onUploadAvatar} onRemoveAvatar={onRemoveAvatar} setUserData={setUserData} showEditUser={showEditUser} isPlatformAdmin={isPlatformAdmin} isSelfHosted={isSelfHosted} organizations={organizations} groups={groups} platformAdminField={platformAdminField} />
        </Modal>
    );
}

interface UserModalSectionProps {
    t: TranslateFn;
    userData: UserFormData;
    setUserData: Dispatch<SetStateAction<UserFormData>>;
    showEmojiPicker: boolean;
    setShowEmojiPicker: Dispatch<SetStateAction<boolean>>;
    onUploadAvatar: (file: File) => void;
    onRemoveAvatar: () => void;
    showEditUser: boolean;
    isPlatformAdmin: boolean;
    isSelfHosted: boolean;
    organizations: AdminOrganization[];
    groups: AdminGroup[];
    platformAdminField: ReactNode;
}

function UserModalSection({ t, userData, setShowEmojiPicker, showEmojiPicker, onUploadAvatar, onRemoveAvatar, setUserData, showEditUser, isPlatformAdmin, isSelfHosted, organizations, groups, platformAdminField }: UserModalSectionProps) {
    return <div className="space-y-4">
        <AvatarPicker userData={userData} setUserData={setUserData} showEmojiPicker={showEmojiPicker} setShowEmojiPicker={setShowEmojiPicker} onUploadAvatar={onUploadAvatar} onRemoveAvatar={onRemoveAvatar} t={t} />
        {!showEditUser && <LabelledField label={t('admin_org.user_modal_username', 'Username')}>{id => <TextField id={id} type="text" value={userData.username} onChange={e => setUserData(p => ({ ...p, username: e.target.value }))} className="w-full" placeholder={t('admin_org.user_modal_username_ph', 'johndoe')} />}</LabelledField>}
        <LabelledField label={t('admin_org.user_modal_display_name', 'Display Name')}>{id => <TextField id={id} type="text" value={userData.displayName} onChange={e => setUserData(p => ({ ...p, displayName: e.target.value }))} className="w-full" placeholder={t('admin_org.user_modal_display_name_ph', 'John Doe')} />}</LabelledField>
        <div className="grid grid-cols-2 gap-4">
            <LabelledField label={t('admin_org.user_modal_first_name', 'First Name')}>{id => <TextField id={id} type="text" value={userData.firstName} onChange={e => setUserData(p => ({ ...p, firstName: e.target.value }))} className="w-full" placeholder={t('admin_org.user_modal_first_name_ph', 'John')} />}</LabelledField>
            <LabelledField label={t('admin_org.user_modal_last_name', 'Last Name')}>{id => <TextField id={id} type="text" value={userData.lastName} onChange={e => setUserData(p => ({ ...p, lastName: e.target.value }))} className="w-full" placeholder={t('admin_org.user_modal_last_name_ph', 'Doe')} />}</LabelledField>
        </div>
        <div className="grid grid-cols-2 gap-4">
            <LabelledField label={t('admin_org.user_modal_email', 'Email')}>{id => <TextField id={id} type="email" value={userData.email} onChange={e => setUserData(p => ({ ...p, email: e.target.value }))} className="w-full" placeholder="john@example.com" />}</LabelledField>
            <LabelledField label={t('admin_org.user_modal_phone', 'Phone')}>{id => <TextField id={id} type="tel" value={userData.phone} onChange={e => setUserData(p => ({ ...p, phone: e.target.value }))} className="w-full" placeholder="+1 555 123 4567" />}</LabelledField>
        </div>
        {userData.workAccount
            ? <PasswordSignInField allowed={!!userData.passwordSignInAllowed} passwordSet={userData.workAccount.passwordSet} onChange={v => setUserData(p => ({ ...p, passwordSignInAllowed: v }))} t={t} />
            : <LabelledField label={showEditUser ? t('admin_org.user_modal_password_new', 'New Password (blank to keep)') : t('admin_org.user_modal_password', 'Password')}>{id => <TextField id={id} type="password" value={userData.password} onChange={e => setUserData(p => ({ ...p, password: e.target.value }))} className="w-full" placeholder="••••••••" />}</LabelledField>}
        {isSelfHosted && showEditUser && <UserCostLimitField value={userData.monthlyCostLimit} onChange={v => setUserData(p => ({ ...p, monthlyCostLimit: v }))} t={t} />}
        {/* Image limits: every deployment, cloud too. The create endpoint has no such field, so edit only. */}
        {showEditUser && (
            <ImageLimitsField
                value={userData.imageLimits}
                onChange={v => setUserData(p => ({ ...p, imageLimits: v }))}
                label={t('image_limits.user_label', 'Image limits')}
                hint={t('image_limits.user_hint', "This person's own limits. An empty window uses their groups (the most generous one), then the organisation's default. 0 lifts the limit for them.")}
            />
        )}
        <OrgAssignment userData={userData} setUserData={setUserData} isPlatformAdmin={isPlatformAdmin} organizations={organizations} groups={groups} t={t} />

        {/* ── Whole server: the platform role, apart from the organisation role above ── */}
        {platformAdminField}

        <GroupChecklist userData={userData} setUserData={setUserData} organizations={organizations} groups={groups} t={t} />
    </div>;
}

/** Self-hosted only: the user's own monthly AI budget; empty falls back to their groups' budgets. */
function UserCostLimitField({ value, onChange, t }: { value: string; onChange: (value: string) => void; t: TranslateFn }) {
    return (
        <div>
            <label htmlFor="user-monthly-cost-limit" className={FIELD_LABEL}>{t('admin_org.user_modal_cost_limit', 'Monthly AI budget (€)')}</label>
            <TextField
                id="user-monthly-cost-limit"
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                value={value}
                onChange={e => onChange(e.target.value)}
                className="w-full"
                placeholder={t('admin_org.cost_limit_placeholder', 'No limit')}
            />
            <p className={FIELD_HINT}>{t('admin_org.user_modal_cost_limit_hint', "Leave empty to use the budget of the user's groups (the highest one applies), or no limit if none of them has one.")}</p>
        </div>
    );
}
