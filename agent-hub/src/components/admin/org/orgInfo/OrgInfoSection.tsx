import { ArrowRight, Building2, Upload } from 'lucide-react';
import type { ChangeEvent, Dispatch, SetStateAction } from 'react';
import DefaultLanguageLine from './DefaultLanguageLine';
import { Field, SECTION_DESC, SECTION_HEADING } from './orgInfoShared';
import type { OrgFormData, OrgNcBinding } from './orgInfoFormRows';
import type { TranslateFn } from '@/hooks/useTranslation';
import { Button, BUTTON_VARIANT_CLASSES } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { Select, TextField } from '@/ui/fields';
import { navigate } from '@/router/history';
import { API_BASE } from '@/utils/helpers';
import { COUNTRIES } from '../../subscriptions/access/countries';

/** The Nextcloud row of the admin dashboard, where the sync is set up. */
const NEXTCLOUD_ROW_PATH = '/app/admin/organisation/nextcloud-sync';

const SYNC_MODE_KEYS: Readonly<Record<string, string>> = {
    mirror_all: 'admin_org_rows.nc_sync_mirror_all',
    selective_groups: 'admin_org_rows.nc_sync_selective_groups',
    manual: 'admin_org_rows.nc_sync_manual',
};

/** The sync mode in words; an id this page does not know is shown as stored. */
function syncModeLabel(t: TranslateFn, mode: string): string {
    return Object.hasOwn(SYNC_MODE_KEYS, mode) ? t(SYNC_MODE_KEYS[mode]) : mode;
}

type Setter = Dispatch<SetStateAction<OrgFormData | null>>;
type TextKey = 'name' | 'tagline' | 'description' | 'email' | 'phone' | 'website' | 'address' | 'billingLine2'
    | 'billingPostalCode' | 'billingCity' | 'kvk' | 'vat';

/**
 * The props of a text field bound to one field of the form. Spread on the
 * kit's TextField, whose label and hint Field ties to it (orgInfoShared).
 */
function bound(field: TextKey, orgData: OrgFormData, setOrgData: Setter) {
    return {
        value: orgData[field],
        onChange: (e: ChangeEvent<HTMLInputElement>) => setOrgData(p => p && ({ ...p, [field]: e.target.value })),
        className: 'w-full',
    };
}

/** A value in the Nextcloud card (an address, a user id). */
const CODE = 'rounded-[var(--ui-radius-sm)] bg-[var(--ui-bg-subtle)] px-1 text-[var(--ui-text)]';

/** Which Nextcloud provisions the CHOSEN organisation's people (its stored binding), with a way to its settings. */
function NcBindingBanner({ t, nc }: { t: TranslateFn; nc: OrgNcBinding }) {
    return (
        <div className="flex items-start gap-3 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] p-4">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)]">
                {/* The Nextcloud mark in its brand colour. */}
                <svg viewBox="0 0 24 24" width="18" height="18" fill="#0082C9" aria-hidden="true">
                    <path d="M12.018 6.537a5.5 5.5 0 00-5.142 3.547 3.62 3.62 0 100 3.832 5.498 5.498 0 0010.284 0 3.62 3.62 0 100-3.832 5.5 5.5 0 00-5.142-3.547zm0 1.987a3.518 3.518 0 11-.001 7.035 3.518 3.518 0 010-7.035z" />
                </svg>
            </div>
            <div className="flex-1 min-w-0">
                <p className={cx('m-0 font-semibold text-[var(--ui-text)]', TEXT_MD)}>
                    {t('admin_org.org_info_nc_title', 'Provisioned through Nextcloud')}
                </p>
                <p className={cx('m-0 mt-0.5 text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {t('admin_org.org_info_nc_desc', 'User accounts and authentication are managed by your Nextcloud instance. Sign-in method and allowed-domain settings are not shown here.')}
                </p>
                <div className={cx('mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[var(--ui-text-muted)]', TEXT_XS)}>
                    {nc.baseUrl && (
                        <span>{t('admin_org.org_info_nc_instance', 'Instance:')} <code className={CODE}>{nc.baseUrl}</code></span>
                    )}
                    {nc.adminUid && (
                        <span>{t('admin_org.org_info_nc_bootstrap', 'Bootstrap admin:')} <code className={CODE}>{nc.adminUid}</code></span>
                    )}
                    <span>{t('admin_org.org_info_nc_sync', 'Sync:')} <span className="text-[var(--ui-text)]">{syncModeLabel(t, nc.syncMode)}</span></span>
                </div>
                <Button variant="ghost" size="sm" className="mt-2 -ml-3" onClick={() => navigate(NEXTCLOUD_ROW_PATH)}>
                    {t('admin_org_rows.nc_sync_open')}
                    <ArrowRight className="size-4" aria-hidden="true" />
                </Button>
            </div>
        </div>
    );
}

interface LogoFieldProps {
    t: TranslateFn;
    logo: string;
    handleLogoUpload: (e: ChangeEvent<HTMLInputElement>) => Promise<void>;
    handleLogoRemove: () => Promise<void>;
}

/** The secondary Button's look on the file picker's label; the ring shows while the hidden input has the keyboard. */
const LOGO_PICKER = cx(
    'inline-flex h-[var(--ui-height-control)] cursor-pointer items-center gap-2 whitespace-nowrap rounded-[var(--ui-radius-md)] px-4 font-medium transition-colors',
    BUTTON_VARIANT_CLASSES.secondary, 'hover:bg-[var(--ui-bg-subtle)]', TEXT_MD,
    'focus-within:outline-[length:var(--ui-focus-width)] focus-within:outline-solid focus-within:outline-offset-2 focus-within:outline-[color:var(--ui-focus)]',
);

function LogoField({ t, logo, handleLogoUpload, handleLogoRemove }: LogoFieldProps) {
    return (
        <Field label={t('org.logo')} hint={t('org.logo_hint')}>
            <div className="flex items-center gap-4">
                {logo ? (
                    <img
                        src={logo.startsWith('/') ? `${API_BASE}${logo}` : logo}
                        alt={t('admin_org.org_info_logo_alt', 'Logo')}
                        className="size-20 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] object-contain p-2"
                    />
                ) : (
                    <div className="flex size-20 items-center justify-center rounded-[var(--ui-radius-lg)] border border-dashed border-[var(--ui-border-strong)] bg-[var(--ui-bg-subtle)]">
                        <Building2 className="size-8 text-[var(--ui-text-subtle)]" strokeWidth={1.75} aria-hidden="true" />
                    </div>
                )}
                <div className="flex flex-col items-start gap-2">
                    {/* A file picker is a label around the input: the kit's secondary look, the page's Save stays the one primary. */}
                    <label className={LOGO_PICKER}>
                        <Upload className="size-4" aria-hidden="true" />
                        {t('org.upload_logo')}
                        <input type="file" accept="image/png,image/jpeg,image/svg+xml,image/webp" className="sr-only" onChange={handleLogoUpload} />
                    </label>
                    {logo && (
                        <Button variant="ghost" size="sm" onClick={handleLogoRemove} className="-ml-3">
                            {t('org.remove_logo')}
                        </Button>
                    )}
                </div>
            </div>
        </Field>
    );
}

type BlockProps = { t: TranslateFn; orgData: OrgFormData; setOrgData: Setter };

/** Invoicing: the billing address the Stripe customer is kept in step with, plus the registration numbers. Cloud only. */
function InvoicingBlock({ t, orgData, setOrgData }: BlockProps) {
    return (
        <div className="space-y-5">
            <div>
                <h3 className={SECTION_HEADING}>{t('org.legal_invoicing')}</h3>
                <p className={SECTION_DESC}>{t('org.legal_subtitle')}</p>
            </div>
            <Field label={t('org.street')} hint={t('org.billing_address_hint')}>
                <TextField type="text" {...bound('address', orgData, setOrgData)} placeholder={t('org.placeholder_street')} />
            </Field>
            <Field label={t('org.address_line2')}>
                <TextField type="text" {...bound('billingLine2', orgData, setOrgData)} placeholder={t('org.placeholder_line2')} />
            </Field>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field label={t('org.postal_code')}>
                    <TextField type="text" {...bound('billingPostalCode', orgData, setOrgData)} placeholder={t('org.placeholder_postal_code')} />
                </Field>
                <Field label={t('org.city')}>
                    <TextField type="text" {...bound('billingCity', orgData, setOrgData)} placeholder={t('org.placeholder_city')} />
                </Field>
            </div>
            <Field label={t('org.country')}>
                <Select value={orgData.billingCountry} onChange={e => setOrgData(p => p && ({ ...p, billingCountry: e.target.value }))} wrapperClassName="w-full">
                    <option value="">{t('org.select_country')}</option>
                    {COUNTRIES.map(c => (
                        <option key={c.code} value={c.code}>{c.name}</option>
                    ))}
                </Select>
            </Field>
            <RegistrationFields t={t} orgData={orgData} setOrgData={setOrgData} />
        </div>
    );
}

function RegistrationFields({ t, orgData, setOrgData }: BlockProps) {
    return (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label={t('org.kvk')}>
                <TextField type="text" {...bound('kvk', orgData, setOrgData)} placeholder={t('org.placeholder_kvk')} />
            </Field>
            <Field label={t('org.vat')}>
                <TextField type="text" {...bound('vat', orgData, setOrgData)} placeholder={t('org.placeholder_vat')} />
            </Field>
        </div>
    );
}

/** Self-hosted: no invoicing (the billing fields feed only the cloud's Stripe customer), the registration numbers alone. */
function LegalDetailsBlock({ t, orgData, setOrgData }: BlockProps) {
    return (
        <div className="space-y-5">
            <div>
                <h3 className={SECTION_HEADING}>{t('admin_org_rows.legal_details')}</h3>
                <p className={SECTION_DESC}>{t('admin_org_rows.legal_details_desc')}</p>
            </div>
            <RegistrationFields t={t} orgData={orgData} setOrgData={setOrgData} />
        </div>
    );
}

interface OrgInfoSectionProps {
    t: TranslateFn;
    /** The cloud edition: the invoicing block shows (its fields feed the Stripe customer). */
    isCloud: boolean;
    orgData: OrgFormData;
    setOrgData: Setter;
    handleLogoUpload: (e: ChangeEvent<HTMLInputElement>) => Promise<void>;
    handleLogoRemove: () => Promise<void>;
    /** A platform administrator: is pointed to Languages, where the server-wide default language changes. */
    isPlatformAdmin?: boolean;
}

/**
 * Organisation info: the CHOSEN organisation's Nextcloud binding (when it has
 * one), branding and contact, the legal details (with invoicing on cloud) and
 * the server's default language, read only. The page title is the dashboard
 * frame's (AdminPage); the blocks keep their own h3 headings.
 */
const OrgInfoSection = ({ t, isCloud, orgData, setOrgData, handleLogoUpload, handleLogoRemove, isPlatformAdmin = false }: OrgInfoSectionProps) => {
    const bind = { orgData, setOrgData };
    return (
        <div className="space-y-8 animate-fadeIn">
            {orgData.nc && <NcBindingBanner t={t} nc={orgData.nc} />}
            <div className="space-y-5">
                <div>
                    <h3 className={SECTION_HEADING}>{t('org.branding')}</h3>
                    <p className={SECTION_DESC}>{t('org.branding_subtitle')}</p>
                </div>
                <LogoField t={t} logo={orgData.logo} handleLogoUpload={handleLogoUpload} handleLogoRemove={handleLogoRemove} />
                <Field label={t('org.company_name')}>
                    <TextField type="text" {...bound('name', orgData, setOrgData)} placeholder={t('org.placeholder_company_name')} />
                </Field>
                <Field label={t('org.tagline')} hint={t('org.tagline_hint')}>
                    <TextField type="text" {...bound('tagline', orgData, setOrgData)} placeholder={t('org.placeholder_tagline')} />
                </Field>
                <Field label={t('org.description')}>
                    <TextField type="text" {...bound('description', orgData, setOrgData)} placeholder={t('org.placeholder_description')} />
                </Field>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <Field label={t('org.email')}>
                        <TextField type="email" {...bound('email', orgData, setOrgData)} placeholder={t('org.placeholder_email')} />
                    </Field>
                    <Field label={t('org.phone')}>
                        <TextField type="tel" {...bound('phone', orgData, setOrgData)} placeholder={t('org.placeholder_phone')} />
                    </Field>
                </div>
                <Field label={t('org.website')}>
                    <TextField type="url" {...bound('website', orgData, setOrgData)} placeholder={t('org.placeholder_website')} />
                </Field>
            </div>

            <div className="border-t border-[var(--ui-border)]" />
            {isCloud ? <InvoicingBlock t={t} {...bind} /> : <LegalDetailsBlock t={t} {...bind} />}

            {/* Draws its own divider: on a server with one language it draws nothing at all. */}
            <DefaultLanguageLine t={t} isPlatformAdmin={isPlatformAdmin} />
        </div>
    );
};

export default OrgInfoSection;
