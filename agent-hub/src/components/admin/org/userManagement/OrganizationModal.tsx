import type { Dispatch, SetStateAction } from 'react';
import { ArrowRight, RotateCcw } from 'lucide-react';
import type { TranslateFn } from '@/hooks/useTranslation';
import { API_BASE } from '@/utils/helpers';
import Modal from '@/components/shared/Modal';
import { ALERT_INFO, CHIP } from '@/components/shared/adminUi';
import { Button, BUTTON_VARIANT_CLASSES } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { Checkbox, TextField } from '@/ui/fields';
import { INTEGRATION_CATALOG } from '@/config/integrationCatalog';
import { useAdminOrgChoice } from '@/components/admin/dashboard/useAdminOrg';
import { useShellProps } from '@/authedApp/useShellProps';
import type { AdminGroup, OrgFormData } from './types';
import { FIELD_HINT, FIELD_LABEL, LabelledField } from './UserModalParts';

/** Where an organisation's integrations are chosen now: Access > Ceiling > Organisation access. */
const ACCESS_CEILING_PATH = 'admin/access/ceiling';

/** A catalogue integration's name, or its id when the catalogue does not know it. */
function integrationLabel(id: string): string {
    return INTEGRATION_CATALOG.find(i => i.id === id)?.label ?? id;
}

interface LegacyIntegrationsProps {
    orgId: string | undefined;
    list: string[] | null | undefined;
    onReset: () => void;
    onClose: () => void;
    t: TranslateFn;
}

/**
 * The organisation's old "Enabled integrations" list, read-only. Which
 * integrations an organisation may use is chosen under Access > Ceiling
 * (Organisation access); this older list is still enforced on top of it until
 * the two are folded into one on the server, so an organisation limited by it
 * shows the limit here and can be handed back to Access by dropping the list
 * (null, saved with the form; the server then reads the Defaults for new
 * organisations, as for any organisation without a list of its own).
 */
function LegacyIntegrations({ orgId, list, onReset, onClose, t }: LegacyIntegrationsProps) {
    const choice = useAdminOrgChoice();
    const { onNavigate } = useShellProps({});
    const openAccess = () => {
        if (orgId) choice?.setOrgId(orgId);
        onNavigate?.(ACCESS_CEILING_PATH);
        onClose();
    };
    const limited = Array.isArray(list);
    return (
        <div data-testid="org-modal-integrations">
            <span className={FIELD_LABEL}>{t('admin_org.org_modal_integrations', 'Enabled Integrations')}</span>
            <p className={cx(FIELD_HINT, 'mb-2 mt-0')}>
                {t('admin_platform.org_modal_integrations_hint', 'Which integrations this organisation may use is chosen under Admin → Access → What the organisation may use. An older list kept on the organisation can still narrow that choice.')}
            </p>
            <div className={`${ALERT_INFO} flex-col`}>
                {limited ? (
                    <>
                        <p className="m-0">{list.length === 1
                            ? t('admin_platform.org_modal_integrations_limited_one', 'Limited by the older list to 1 integration:')
                            : t('admin_platform.org_modal_integrations_limited', 'Limited by the older list to {count} integrations:', { count: list.length })}</p>
                        <div className="flex flex-wrap gap-1.5">
                            {list.length === 0
                                ? <span className={CHIP}>{t('admin_platform.org_modal_integrations_none', 'None')}</span>
                                : list.map(id => <span key={id} className={CHIP}>{integrationLabel(id)}</span>)}
                        </div>
                    </>
                ) : (
                    // Without a list of its own the server falls back to the Defaults for new organisations (resolveOrgAllowList), not to "all".
                    <p className="m-0">{t('admin_platform.org_modal_integrations_all', "No older list: the organisation follows this server's Defaults for new organisations, within what Access allows it.")}</p>
                )}
                <div className="flex flex-wrap gap-2 pt-1">
                    {limited ? (
                        <Button variant="secondary" size="sm" icon={RotateCcw} onClick={onReset} data-testid="org-modal-integrations-reset">
                            {t('admin_platform.org_modal_integrations_reset', 'Drop the older list')}
                        </Button>
                    ) : null}
                    {onNavigate ? (
                        <Button variant="ghost" size="sm" onClick={openAccess}>
                            {t('admin_platform.org_modal_integrations_manage', 'Choose in Admin → Access')}
                            <ArrowRight className="size-4" aria-hidden="true" />
                        </Button>
                    ) : null}
                </div>
            </div>
        </div>
    );
}

export interface OrganizationModalProps {
    open: boolean;
    onClose: () => void;
    showEditOrg: boolean;
    orgData: OrgFormData;
    setOrgData: Dispatch<SetStateAction<OrgFormData>>;
    groups: AdminGroup[];
    isFullAdmin: boolean | undefined;
    onSubmitAdd: () => void;
    onSubmitUpdate: () => void;
    onUploadLogo: (file: File) => void;
    onRemoveLogo: () => void;
    t: TranslateFn;
}

/** A large form (logo, details, groups): stays the shared Modal (the kit's Dialog is for one short decision). */
export default function OrganizationModal({
    open, onClose, showEditOrg, orgData, setOrgData, groups, isFullAdmin, onSubmitAdd, onSubmitUpdate, onUploadLogo, onRemoveLogo, t,
}: OrganizationModalProps) {
    return (
        <Modal
            open={open}
            onClose={onClose}
            title={showEditOrg ? t('admin.sec_org_edit_title', 'Edit organisation') : t('admin.sec_org_add_title', 'New organisation')}
            size="lg"
            footer={
                <>
                    <Button variant="ghost" onClick={onClose}>
                        {t('admin.sec_cancel', 'Cancel')}
                    </Button>
                    <Button variant="primary" onClick={showEditOrg ? onSubmitUpdate : onSubmitAdd}>
                        {showEditOrg ? t('admin.sec_save', 'Save') : t('admin.sec_org_add_submit', 'Add organisation')}
                    </Button>
                </>
            }
        >
            <div className="space-y-4">
                {/* Company Logo */}
                <div>
                    <span className={cx(FIELD_LABEL, 'mb-2')}>{t('admin_org.org_modal_logo', 'Company Logo')}</span>
                    <div className="flex items-center gap-4">
                        {orgData.logo && (
                            <img src={orgData.logo.startsWith('/') ? `${API_BASE}${orgData.logo}` : orgData.logo} alt={t('admin_org.org_modal_logo_alt', 'Logo')} className="size-16 rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] object-contain" />
                        )}
                        <div className="flex items-center gap-2">
                            {/* The file input stays a native one inside its label (the kit has no upload control). */}
                            <label className={cx('inline-flex h-[var(--ui-height-control)] cursor-pointer items-center gap-2 rounded-[var(--ui-radius-md)] px-4 font-medium', TEXT_MD, BUTTON_VARIANT_CLASSES.secondary)}>
                                {t('admin_org.org_modal_upload_logo', 'Upload Logo')}
                                <input type="file" accept="image/png,image/jpeg,image/svg+xml,image/webp" className="hidden" onChange={(e) => {
                                    const file = e.target.files?.[0];
                                    if (file) onUploadLogo(file);
                                }} />
                            </label>
                            {orgData.logo && (
                                <Button variant="ghost" size="sm" onClick={onRemoveLogo}>{t('admin_org.org_modal_remove', 'Remove')}</Button>
                            )}
                        </div>
                    </div>
                    <p className={FIELD_HINT}>{t('admin_org.org_modal_logo_hint', 'Recommended: PNG or SVG, max 500x200px')}</p>
                </div>
                <LabelledField label={t('admin_org.org_modal_company_name', 'Company Name')}>{id => <TextField id={id} type="text" value={orgData.name} onChange={e => setOrgData(p => ({ ...p, name: e.target.value }))} className="w-full" placeholder={t('admin_platform.org_modal_name_ph', 'Company name')} />}</LabelledField>
                <LabelledField label={t('admin_org.org_modal_tagline', 'Company Details / Tagline')}>{id => <TextField id={id} type="text" value={orgData.tagline} onChange={e => setOrgData(p => ({ ...p, tagline: e.target.value }))} className="w-full" placeholder={t('admin_platform.org_modal_tagline_ph', 'A short line about the organisation')} />}</LabelledField>
                <LabelledField label={t('admin_org.org_modal_description', 'Description')}>{id => <TextField id={id} type="text" value={orgData.description} onChange={e => setOrgData(p => ({ ...p, description: e.target.value }))} className="w-full" placeholder={t('admin_platform.org_modal_desc_ph', 'What this organisation is for')} />}</LabelledField>
                <LabelledField label={t('admin_org.org_modal_address', 'Address')}>{id => <TextField id={id} type="text" value={orgData.address} onChange={e => setOrgData(p => ({ ...p, address: e.target.value }))} className="w-full" placeholder={t('admin_platform.org_modal_address_ph', 'Street and number, postcode and city')} />}</LabelledField>
                <div className="grid grid-cols-2 gap-4">
                    <LabelledField label={t('admin_org.org_modal_email', 'Email')}>{id => <TextField id={id} type="email" value={orgData.email} onChange={e => setOrgData(p => ({ ...p, email: e.target.value }))} className="w-full" placeholder="info@example.com" />}</LabelledField>
                    <LabelledField label={t('admin_org.org_modal_phone', 'Phone')}>{id => <TextField id={id} type="tel" value={orgData.phone} onChange={e => setOrgData(p => ({ ...p, phone: e.target.value }))} className="w-full" placeholder="+1 555 123 4567" />}</LabelledField>
                </div>
                <LabelledField label={t('admin_org.org_modal_website', 'Website')}>{id => <TextField id={id} type="url" value={orgData.website} onChange={e => setOrgData(p => ({ ...p, website: e.target.value }))} className="w-full" placeholder="www.example.com" />}</LabelledField>
                <div className="grid grid-cols-2 gap-4">
                    <LabelledField label={t('admin_org.org_modal_kvk', 'Chamber of Commerce')}>{id => <TextField id={id} type="text" value={orgData.kvk} onChange={e => setOrgData(p => ({ ...p, kvk: e.target.value }))} className="w-full" placeholder="12345678" />}</LabelledField>
                    <LabelledField label={t('admin_org.org_modal_vat', 'VAT Number')}>{id => <TextField id={id} type="text" value={orgData.vat} onChange={e => setOrgData(p => ({ ...p, vat: e.target.value }))} className="w-full" placeholder={t('admin_org.org_modal_vat_ph', 'XX123456789')} />}</LabelledField>
                </div>
                <div>
                    <label className="flex cursor-pointer items-center gap-3 rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-3">
                        <Checkbox checked={orgData.allowSignup || false} onChange={e => setOrgData(p => ({ ...p, allowSignup: e.target.checked }))} />
                        <span>
                            <span className={cx('block font-medium text-[var(--ui-text)]', TEXT_MD)}>{t('admin_org.org_modal_signup', 'Allow Public Signup')}</span>
                            <span className={cx('block text-[var(--ui-text-muted)]', TEXT_SM)}>{t('admin_org.org_modal_signup_hint', 'Users can register themselves for this organisation')}</span>
                        </span>
                    </label>
                </div>
                <div>
                    <span className={FIELD_LABEL}>{t('admin_org.org_modal_default_groups', 'Default Groups')}</span>
                    <p className={cx(FIELD_HINT, 'mb-2 mt-0')}>{t('admin_org.org_modal_default_groups_hint', 'New users will be automatically assigned to these groups')}</p>
                    <div className="max-h-40 overflow-auto rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-2">
                        {groups.filter(g => !g.organizationId || g.organizationId === orgData.id).map(g => (
                            <label key={g.id} className="flex cursor-pointer items-center gap-2.5 rounded-[var(--ui-radius-sm)] px-2 py-1.5 transition-colors hover:bg-[var(--ui-bg-hover)]">
                                <Checkbox checked={(orgData.defaultGroups || []).includes(g.id)} onChange={e => setOrgData(prev => ({ ...prev, defaultGroups: e.target.checked ? [...(prev.defaultGroups || []), g.id] : (prev.defaultGroups || []).filter(x => x !== g.id) }))} />
                                <span className="min-w-0 flex-1">
                                    <span className={cx('block font-medium text-[var(--ui-text)]', TEXT_MD)}>{g.name}</span>
                                    {g.description && <span className={cx('block text-[var(--ui-text-muted)]', TEXT_SM)}>{g.description}</span>}
                                </span>
                            </label>
                        ))}
                        {groups.length === 0 && <p className={cx('m-0 px-2 py-1 text-[var(--ui-text-muted)]', TEXT_MD)}>{t('admin_org.org_modal_no_groups', 'No groups available. Create groups first.')}</p>}
                    </div>
                </div>
                {/* The older per-organisation integrations list (Super Admin only), read-only. */}
                {isFullAdmin && showEditOrg && (
                    <LegacyIntegrations
                        orgId={orgData.id}
                        list={orgData.enabledIntegrations}
                        onReset={() => setOrgData(p => ({ ...p, enabledIntegrations: null }))}
                        onClose={onClose}
                        t={t}
                    />
                )}
            </div>
        </Modal>
    );
}
