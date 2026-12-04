import { AlertTriangle, Globe, Network, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { COUNTRIES, EU_EEA, countryName, countryFlag } from './countries';
import type { GeoMode, SignupSettings, UpdateSetting } from './useSignupSettings';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Banner } from '../ui/Banner';
import { Card } from '../ui/Card';
import { Checkbox, Toggle } from '../ui/Toggle';
import { cx, FOCUS_RING, FOCUS_RING_INSET, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { SearchField } from '@/ui/fields';
import { SegmentedControl } from '@/ui/SegmentedControl';

interface GeoRestrictionsProps {
    settings: SignupSettings;
    update: UpdateSetting;
}

/** The countries in force as removable chips, plus the EU/EEA preset and clear-all. */
function SelectedCountries({ settings, update }: GeoRestrictionsProps) {
    const { t } = useTranslation();
    const { geoMode, geoCountries } = settings;
    const removeCountry = (code: string) => update('geoCountries', prev => prev.filter(c => c !== code));
    const addEuEea = () => update('geoCountries', prev => [...new Set([...prev, ...EU_EEA])]);
    return (
        <>
            <div className="flex flex-wrap gap-1.5">
                {geoCountries.length === 0 && (
                    <span className="text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)] italic">
                        {geoMode === 'allowlist' ? t('admin_subscriptions.access_geo_none_allow', 'No countries selected: all signups will be blocked.') : t('admin_subscriptions.access_geo_none', 'No countries selected.')}
                    </span>
                )}
                {geoCountries.map(code => (
                    <button
                        key={code}
                        type="button"
                        onClick={() => removeCountry(code)}
                        title={t('admin_subscriptions.access_remove', 'Remove')}
                        className={cx('inline-flex h-7 items-center gap-1 rounded-[var(--ui-radius-sm)] border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] px-2 font-medium text-[var(--ui-text)] hover:border-[var(--ui-danger)] hover:text-[var(--ui-danger)]', TEXT_SM, FOCUS_RING)}
                    >
                        <span>{countryFlag(code)}</span>
                        <span>{countryName(code)}</span>
                        <X className="size-3.5" aria-hidden="true" />
                    </button>
                ))}
            </div>

            <div className="flex items-center gap-2">
                <Button size="sm" variant="secondary" onClick={addEuEea}>{t('admin_subscriptions.access_eu_preset', '+ EU/EEA preset')}</Button>
                {geoCountries.length > 0 && (
                    <Button size="sm" variant="ghost" onClick={() => update('geoCountries', [])}>{t('admin_subscriptions.access_clear_all', 'Clear all')}</Button>
                )}
            </div>
        </>
    );
}

interface CountryPickerProps extends GeoRestrictionsProps {
    /** Owned by the card, so the search survives switching the mode off and on. */
    countrySearch: string;
    setCountrySearch: (q: string) => void;
}

/** Search the country list and add one. */
function CountryPicker({ settings, update, countrySearch, setCountrySearch }: CountryPickerProps) {
    const { t } = useTranslation();
    const { geoCountries } = settings;
    const addCountry = (code: string) => update('geoCountries', prev => prev.includes(code) ? prev : [...prev, code]);
    const availableCountries = useMemo(() => {
        const q = countrySearch.trim().toLowerCase();
        return COUNTRIES.filter(c =>
            !geoCountries.includes(c.code) &&
            (!q || c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q))
        );
    }, [countrySearch, geoCountries]);
    return (
        <div>
            <SearchField
                value={countrySearch}
                onChange={setCountrySearch}
                label={t('admin_subscriptions.access_search_countries', 'Search countries to add…')}
            />
            <div className="mt-2 max-h-44 overflow-y-auto rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] divide-y divide-[var(--ui-border)]">
                {availableCountries.length === 0 ? (
                    <div className="px-3 py-2 text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)]">{t('admin_subscriptions.access_no_matches', 'No matches.')}</div>
                ) : availableCountries.map(c => (
                    <button
                        key={c.code}
                        type="button"
                        onClick={() => addCountry(c.code)}
                        className={cx('flex w-full items-center gap-2 px-3 py-2 text-left text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)]', TEXT_MD, FOCUS_RING_INSET)}
                    >
                        <span>{countryFlag(c.code)}</span>
                        <span className="flex-1">{c.name}</span>
                        <span className="text-[length:var(--ui-text-xs)] leading-[var(--ui-leading-xs)] text-[var(--ui-text-muted)]">{c.code}</span>
                    </button>
                ))}
            </div>
        </div>
    );
}

/** Which countries may create accounts, by the signup request's IP location. */
export default function GeoRestrictions({ settings, update }: GeoRestrictionsProps) {
    const { t } = useTranslation();
    const GEO_MODES: { id: GeoMode; label: string }[] = [
        { id: 'off',       label: t('admin_subscriptions.access_geo_off', 'Off') },
        { id: 'allowlist', label: t('admin_subscriptions.access_geo_allowlist', 'Allowlist') },
        { id: 'blocklist', label: t('admin_subscriptions.access_geo_blocklist', 'Blocklist') },
    ];
    const { geoMode } = settings;
    const [countrySearch, setCountrySearch] = useState('');
    return (
        <Card className="mb-6 space-y-4 !p-5">
            <div className="flex items-start gap-2">
                <Globe className="mt-1 size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />
                <div>
                    <h3 className="text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)] font-semibold text-[var(--ui-text)]">{t('admin_subscriptions.access_geo_title', 'Geo restrictions')}</h3>
                    <p className="text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)]">
                        {t('admin_subscriptions.access_geo_desc', 'Restrict which countries can create accounts, based on the signup request\'s IP location.')}
                    </p>
                </div>
            </div>

            {/* Mode selector */}
            <SegmentedControl
                options={GEO_MODES}
                value={geoMode}
                onChange={m => update('geoMode', m)}
                label={t('admin_subscriptions.access_geo_title', 'Geo restrictions')}
            />

            {geoMode !== 'off' && (
                <>
                    <p className="text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)]">
                        {geoMode === 'allowlist'
                            ? t('admin_subscriptions.access_geo_allow_hint', 'Only allow signups from these countries:')
                            : t('admin_subscriptions.access_geo_block_hint', 'Block signups from these countries:')}
                    </p>

                    <SelectedCountries settings={settings} update={update} />
                    <CountryPicker settings={settings} update={update} countrySearch={countrySearch} setCountrySearch={setCountrySearch} />

                    <div className="pt-1 border-t border-[var(--ui-border)]" />

                    <Checkbox
                        checked={settings.geoBlockUnknown}
                        onChange={v => update('geoBlockUnknown', v)}
                        label={t('admin_subscriptions.access_geo_unknown', 'Block signups when the country can\'t be determined')}
                    />

                    <Toggle
                        flat
                        checked={settings.geoApplyConnector}
                        onChange={v => update('geoApplyConnector', v)}
                        icon={Network}
                        label={t('admin_subscriptions.access_geo_connector', 'Also apply to Nextcloud connector signups')}
                        description={t('admin_subscriptions.access_geo_connector_desc', 'When a new Nextcloud user is auto-provisioned, check the connecting Nextcloud server\'s location (not the individual user\'s).')}
                    />

                    <Banner tone="warning" icon={AlertTriangle}>
                        {t('admin_subscriptions.access_geo_warning', 'Geo-blocking is best-effort: it relies on IP geolocation, which is approximate and can be bypassed with a VPN. Use it as a guardrail, not a hard security boundary.')}
                    </Banner>
                </>
            )}
        </Card>
    );
}
