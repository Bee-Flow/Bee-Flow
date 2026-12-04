// The blocks of the user form (UserModal): the avatar picker, the organisation
// assignment and the group checklist, drawn with the kit.

import { Building, Image, Smile } from 'lucide-react';
import { useId, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { ORG_ROLES } from '@/config/orgRoles';
import type { TranslateFn } from '@/hooks/useTranslation';
import { API_BASE } from '@/utils/helpers';
import { Button, BUTTON_VARIANT_CLASSES } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { Checkbox, FIELD, Select } from '@/ui/fields';
import type { AdminGroup, AdminOrganization, UserFormData } from './types';

const EMOJI_CHOICES = ['😀', '😎', '🤖', '👨', '👩', '👤', '🧑‍💻', '👨‍💼', '👩‍💼', '🦸', '🧙', '👷', '🎅', '🐝', '🦊', '🐱', '🐶', '🐻', '🦁', '🐸', '🌟', '⭐', '🔥', '💡', '🎯', '🚀', '💻', '🛡️', '🎨', '📊', '🔧', '⚡'];

/** A field's label: 14 px medium, above its control. */
export const FIELD_LABEL = cx('mb-1 block font-medium text-[var(--ui-text)]', TEXT_MD);

/** A hint under a field. */
export const FIELD_HINT = cx('m-0 mt-1 text-[var(--ui-text-muted)]', TEXT_SM);

/** A quiet group label inside a list: sentence case, 12 px, medium, subtle. */
const LIST_LABEL = cx('mb-1 px-1 font-medium text-[var(--ui-text-subtle)]', TEXT_XS);

type SetUserData = Dispatch<SetStateAction<UserFormData>>;

/** A labelled field: the label points at the control through `id`. */
export function LabelledField({ label, children }: { label: string; children: (id: string) => ReactNode }) {
    const id = useId();
    return (
        <div>
            <label htmlFor={id} className={FIELD_LABEL}>{label}</label>
            {children(id)}
        </div>
    );
}

function avatarSrc(avatar: string): string {
    return avatar.startsWith('/') ? `${API_BASE}${avatar}` : avatar;
}

interface AvatarPickerProps {
    userData: UserFormData;
    setUserData: SetUserData;
    showEmojiPicker: boolean;
    setShowEmojiPicker: Dispatch<SetStateAction<boolean>>;
    onUploadAvatar: (file: File) => void;
    onRemoveAvatar: () => void;
    t: TranslateFn;
}

/** The avatar: a preview, the emoji grid, an upload and remove. */
export function AvatarPicker({ userData, setUserData, showEmojiPicker, setShowEmojiPicker, onUploadAvatar, onRemoveAvatar, t }: AvatarPickerProps) {
    return (
        <div>
            <span className={cx(FIELD_LABEL, 'mb-2')}>{t('admin_org.user_modal_avatar', 'Avatar')}</span>
            <div className="flex items-center gap-4">
                <div className="flex size-16 items-center justify-center overflow-hidden rounded-full border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)]">
                    {userData.avatarType === 'emoji' && userData.avatar ? (
                        <span className="text-3xl">{userData.avatar}</span>
                    ) : userData.avatarType === 'image' && userData.avatar ? (
                        <img src={avatarSrc(userData.avatar)} alt="" className="size-full object-cover" />
                    ) : (
                        <span className="text-xl font-semibold text-[var(--ui-text-muted)]">{(userData.displayName?.[0] || '?').toUpperCase()}</span>
                    )}
                </div>
                <div className="flex flex-wrap gap-2">
                    <Button variant="secondary" size="sm" icon={Smile} onClick={() => setShowEmojiPicker(!showEmojiPicker)} aria-pressed={showEmojiPicker}>
                        {t('admin_org.user_modal_emoji', 'Emoji')}
                    </Button>
                    {/* The file input stays a native one inside its label (the kit has no upload control). */}
                    <label className={cx('inline-flex h-[var(--ui-height-control-sm)] cursor-pointer items-center gap-2 rounded-[var(--ui-radius-md)] px-3 font-medium', TEXT_SM, BUTTON_VARIANT_CLASSES.secondary)}>
                        <Image className="size-4" aria-hidden="true" /> {t('admin_org.user_modal_upload', 'Upload')}
                        <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) onUploadAvatar(file);
                        }} />
                    </label>
                    {userData.avatar && (
                        <Button variant="ghost" size="sm" onClick={onRemoveAvatar}>{t('admin_org.user_modal_remove', 'Remove')}</Button>
                    )}
                </div>
            </div>
            {showEmojiPicker && (
                <div className="mt-3 grid max-h-40 grid-cols-8 gap-1.5 overflow-auto rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-3">
                    {EMOJI_CHOICES.map(emoji => (
                        <button
                            key={emoji}
                            type="button"
                            onClick={() => { setUserData(p => ({ ...p, avatar: emoji, avatarType: 'emoji' })); setShowEmojiPicker(false); }}
                            aria-pressed={userData.avatar === emoji}
                            className={cx(
                                'flex size-8 cursor-pointer items-center justify-center rounded-[var(--ui-radius-sm)] text-lg transition-colors',
                                userData.avatar === emoji ? 'bg-[var(--ui-bg-selected)] ring-1 ring-[var(--ui-text)]' : 'hover:bg-[var(--ui-bg-hover)]',
                                FOCUS_RING,
                            )}
                        >{emoji}</button>
                    ))}
                </div>
            )}
        </div>
    );
}

interface OrgAssignmentProps {
    userData: UserFormData;
    setUserData: SetUserData;
    isPlatformAdmin: boolean;
    organizations: AdminOrganization[];
    groups: AdminGroup[];
    t: TranslateFn;
}

/** The organisation a person belongs to and their role in it. */
export function OrgAssignment({ userData, setUserData, isPlatformAdmin, organizations, groups, t }: OrgAssignmentProps) {
    const orgFieldId = useId();
    const onOrgChange = (newOrgId: string) => {
        // When org changes, auto-assign to org's default groups
        const orgGroups = groups.filter(g => g.organizationId === newOrgId);
        const otherGroups = (userData.groups || []).filter(gid => {
            const g = groups.find(gr => gr.id === gid);
            return !g?.organizationId; // keep non-org groups
        });
        const newGroups = newOrgId
            ? [...otherGroups, ...(orgGroups.length > 0 ? [orgGroups[0].id] : [])]
            : otherGroups;
        setUserData(p => ({ ...p, organizationId: newOrgId, groups: newGroups, orgRole: newOrgId ? (p.orgRole || 'member') : '' }));
    };
    return (
        <div className="rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-4">
            <div className="mb-3 flex items-center gap-2">
                <Building className="size-4 text-[var(--ui-text-muted)]" strokeWidth={1.75} aria-hidden="true" />
                <span className={cx('font-semibold text-[var(--ui-text)]', TEXT_MD)}>{t('admin_org.user_modal_org_assignment', 'Organisation Assignment')}</span>
            </div>

            {/* Org selector — operators only. Tenant membership is not an
            org admin's to change (the server answers 403
            cross_org_move_denied), so they see it, they cannot set it. */}
            <div className="mb-3">
                <label htmlFor={orgFieldId} className={cx('mb-1 block font-medium text-[var(--ui-text-muted)]', TEXT_SM)}>{t('admin_org.user_modal_organisation', 'Organisation')}</label>
                {!isPlatformAdmin ? (
                    <div id={orgFieldId} className={cx(FIELD, 'flex w-full items-center bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)] hover:border-[var(--ui-border-strong)]')}>
                        {organizations.find(o => o.id === userData.organizationId)?.name
                            || t('admin.sec_no_organisation', '— No organisation —')}
                    </div>
                ) : (
                    <Select id={orgFieldId} value={userData.organizationId || ''} onChange={e => onOrgChange(e.target.value)} wrapperClassName="w-full">
                        <option value="">{t('admin.sec_no_organisation', '— No organisation —')}</option>
                        {organizations.map(org => (
                            <option key={org.id} value={org.id}>{org.name}</option>
                        ))}
                    </Select>
                )}
            </div>

            {userData.organizationId && (
                <div>
                    <span className={cx('mb-1.5 block font-medium text-[var(--ui-text-muted)]', TEXT_SM)}>{t('admin_org.user_modal_org_role', 'Organisation Role')}</span>
                    <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={t('admin_org.user_modal_org_role', 'Organisation Role')}>
                        {ORG_ROLES.map((r) => {
                            const isSelected = userData.orgRole === r.id;
                            return (
                                <button
                                    key={r.id}
                                    type="button"
                                    onClick={() => setUserData(p => ({ ...p, orgRole: r.id }))}
                                    role="radio"
                                    aria-checked={isSelected}
                                    className={cx(
                                        'flex items-start gap-2 rounded-[var(--ui-radius-md)] border p-2.5 text-left transition-colors',
                                        isSelected ? 'border-[var(--ui-text)] bg-[var(--ui-bg-selected)]' : 'border-[var(--ui-border)] bg-[var(--ui-bg-surface)] hover:bg-[var(--ui-bg-hover)]',
                                        FOCUS_RING,
                                    )}
                                >
                                    <span aria-hidden="true" className={cx('mt-0.5 flex size-3.5 shrink-0 items-center justify-center rounded-full border-2', isSelected ? 'border-[var(--ui-text)]' : 'border-[var(--ui-border-strong)]')}>
                                        {isSelected && <span className="size-1.5 rounded-full bg-[var(--ui-text)]" />}
                                    </span>
                                    <span>
                                        <span className={cx('block font-medium text-[var(--ui-text)]', TEXT_SM)}>{r.label}</span>
                                        <span className={cx('block text-[var(--ui-text-muted)]', TEXT_XS)}>{r.description}</span>
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                </div>
            )}

            {!userData.organizationId && (
                <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('admin_org.user_modal_select_org', 'Select an organisation to assign this user and set their role.')}</p>
            )}
        </div>
    );
}

/** One titled block of group ticks. */
function GroupTicks({ title, groups, userData, setUserData }: { title: string | undefined; groups: AdminGroup[]; userData: UserFormData; setUserData: SetUserData }) {
    return (
        <div className="mb-2">
            <div className={LIST_LABEL}>{title}</div>
            <div className="space-y-0.5">
                {groups.map(g => (
                    <label key={g.id} className="flex cursor-pointer items-center gap-2.5 rounded-[var(--ui-radius-sm)] px-2 py-1.5 transition-colors hover:bg-[var(--ui-bg-hover)]">
                        <Checkbox
                            checked={(userData.groups || []).includes(g.id)}
                            onChange={e => setUserData(prev => ({ ...prev, groups: e.target.checked ? [...(prev.groups || []), g.id] : (prev.groups || []).filter(x => x !== g.id) }))}
                        />
                        <span className="min-w-0 flex-1">
                            <span className={cx('block font-medium text-[var(--ui-text)]', TEXT_MD)}>{g.name}</span>
                            {g.description && <span className={cx('block text-[var(--ui-text-muted)]', TEXT_SM)}>{g.description}</span>}
                        </span>
                    </label>
                ))}
            </div>
        </div>
    );
}

/** The groups a person is in: the global ones first, then each organisation's. */
export function GroupChecklist({ userData, setUserData, organizations, groups, t }: Omit<OrgAssignmentProps, 'isPlatformAdmin'>) {
    const globalGroups = groups.filter(g => !g.organizationId);
    return (
        <div>
            <span className={cx(FIELD_LABEL, 'mb-2')}>{t('admin_org.user_modal_groups', 'Groups')}</span>
            <div className="max-h-48 overflow-auto rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-2">
                {globalGroups.length > 0 && (
                    <GroupTicks title={t('admin_org.user_modal_global_groups', 'Global Groups')} groups={globalGroups} userData={userData} setUserData={setUserData} />
                )}
                {organizations.map(org => {
                    const orgGroups = groups.filter(g => g.organizationId === org.id);
                    if (orgGroups.length === 0) return null;
                    return <GroupTicks key={org.id} title={org.name} groups={orgGroups} userData={userData} setUserData={setUserData} />;
                })}
                {groups.length === 0 && <p className={cx('m-0 px-2 py-1 text-[var(--ui-text-muted)]', TEXT_MD)}>{t('admin_org.user_modal_no_groups', 'No groups available')}</p>}
            </div>
        </div>
    );
}
