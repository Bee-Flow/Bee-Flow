import { CreditCard, KeyRound, Shield, Lock, Brain, DatabaseZap, Handshake, Info, X, Plus } from 'lucide-react';
import { cloneElement, isValidElement, useId, useState, useRef } from 'react';
import type { ComponentType, KeyboardEvent, ReactElement, ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import type { AuthMethodId } from './signInAvailability';
import type { TranslateFn } from '@/hooks/useTranslation';
import { SettingsGroup } from '@/components/shared/SettingsList';
import { CHIP, HINT } from '@/components/shared/adminUi';
import { Button } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { Select, TextField } from '@/ui/fields';

// Map a 3-letter currency code to its glyph for inline display.
const currencySym = (c: string | null | undefined): string => ({ EUR: '€', USD: '$', GBP: '£' }[String(c || 'EUR').toUpperCase()] || (c || '€'));

// Labelled form field wrapper. Defined at module scope (not inside the panel's
// render) so its component identity is stable across renders — otherwise React
// remounts the wrapped input on every keystroke and the field loses focus.
// A single input/select/textarea child (or the kit's TextField / Select) is
// tied to the label (htmlFor/id) and to the hint (aria-describedby); any other
// child (the logo picker) keeps a plain caption, as a label pointing at a
// <div> names nothing. Label, control, then the hint under it.
const FORM_CONTROLS = new Set<unknown>(['input', 'select', 'textarea', TextField, Select]);

/** A heading inside an organisation settings page: 16 px semibold (the page's h1 is the frame's). */
const SECTION_HEADING = 'm-0 font-semibold text-[var(--ui-text)] text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)]';
/** The one muted line under such a heading. */
const SECTION_DESC = cx('m-0 mt-1 text-[var(--ui-text-muted)]', TEXT_SM);
interface FieldProps {
    label: ReactNode;
    hint?: ReactNode;
    children: ReactNode;
}

type ControlProps = { id?: string; 'aria-describedby'?: string };

const Field = ({ label, hint, children }: FieldProps) => {
    const autoId = useId();
    const isControl = isValidElement<ControlProps>(children) && FORM_CONTROLS.has(children.type);
    const control = isControl ? (children as ReactElement<ControlProps>) : null;
    const controlId = control ? (control.props.id || autoId) : undefined;
    const hintId = hint ? `${autoId}-hint` : undefined;
    return (
        <div>
            <label htmlFor={controlId} className={cx('mb-1.5 block font-medium text-[var(--ui-text)]', TEXT_MD)}>{label}</label>
            {control
                ? cloneElement(control, { id: controlId, 'aria-describedby': hintId })
                : children}
            {hint && <p id={hintId} className={cx('m-0 mt-1.5 text-[var(--ui-text-muted)]', TEXT_SM)}>{hint}</p>}
        </div>
    );
};

// Skeleton loader — the page body only: the settings shell draws the menu
// and the frame, so a sidebar column here would be a phantom second one.
const Skeleton = () => (
    <div className="space-y-5 animate-pulse">
        <div className="h-6 w-40 rounded-[var(--ui-radius-sm)] bg-[var(--ui-bg-subtle)]" />
        {[1, 2, 3].map(i => (
            <div key={i} className="space-y-1.5">
                <div className="h-4 w-24 rounded-[var(--ui-radius-sm)] bg-[var(--ui-bg-subtle)]" />
                <div className="h-9 w-full rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)]" />
            </div>
        ))}
    </div>
);

type MethodIconProps = { className?: string; 'aria-hidden'?: boolean | 'true' | 'false' };

const PasswordIcon = ({ className = 'w-5 h-5', ...rest }: MethodIconProps) => (
    <svg className={className} {...rest} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
        <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </svg>
);

const GoogleIcon = ({ className = 'w-5 h-5', ...rest }: MethodIconProps) => (
    <svg className={className} {...rest} viewBox="0 0 24 24">
        <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z" fill="#4285F4" />
        <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
        <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05" />
        <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335" />
    </svg>
);

const MicrosoftIcon = ({ className = 'w-5 h-5', ...rest }: MethodIconProps) => (
    <svg className={className} {...rest} viewBox="0 0 24 24">
        <rect x="1" y="1" width="10" height="10" fill="#F25022" />
        <rect x="13" y="1" width="10" height="10" fill="#7FBA00" />
        <rect x="1" y="13" width="10" height="10" fill="#00A4EF" />
        <rect x="13" y="13" width="10" height="10" fill="#FFB900" />
    </svg>
);

interface AuthMethodOption {
    id: AuthMethodId;
    nameKey: string;
    descKey: string;
    /** The method's own mark: the provider logo on that provider's card only. */
    Icon: ComponentType<MethodIconProps>;
}

/** The methods an organisation can prefer, in the order the cards show them. */
const AUTH_METHODS: readonly AuthMethodOption[] = [
    { id: 'password', nameKey: 'org_signin.method_password', descKey: 'org.password_auth_desc', Icon: PasswordIcon },
    { id: 'google', nameKey: 'org.google_auth', descKey: 'org.google_auth_desc', Icon: GoogleIcon },
    { id: 'microsoft', nameKey: 'org.microsoft_auth', descKey: 'org.microsoft_auth_desc', Icon: MicrosoftIcon },
];

interface OrgSettingsSection {
    id: string;
    labelKey: string;
    icon: LucideIcon;
}

/**
 * OrgInfoPanel's parts, as the phone's Settings > Organisation lists them
 * (pages/AdvancedSettings). The mobile org index is pinned to these ids and
 * label keys (mobile org/model/sections.lockstep.test.ts).
 */
const SECTIONS: OrgSettingsSection[] = [
    { id: 'license', labelKey: 'settings.license_usage', icon: CreditCard },
    { id: 'auth', labelKey: 'settings.signin_method', icon: KeyRound },
    { id: 'privacy', labelKey: 'settings.privacy_shield', icon: Shield },
    { id: 'encryption', labelKey: 'settings.encryption', icon: Lock },
    { id: 'ai_context', labelKey: 'settings.ai_context', icon: Brain },
    { id: 'integration_cache', labelKey: 'settings.integration_cache', icon: DatabaseZap },
    // The Cowork policy, reachable without the Privacy Shield (the dashboard's Organisation > Cowork row).
    { id: 'cowork', labelKey: 'admin_nav.cowork', icon: Handshake },
    { id: 'info', labelKey: 'settings.org_info', icon: Info },
];

// ── Allowed Domains editor (tag-input) ──
interface AllowedDomainsEditorProps {
    domains?: string[];
    onChange: (domains: string[]) => void;
    t: TranslateFn;
}

const AllowedDomainsEditor = ({ domains = [], onChange, t }: AllowedDomainsEditorProps) => {
    const [inputValue, setInputValue] = useState('');
    const [error, setError] = useState('');
    const inputRef = useRef<HTMLInputElement | null>(null);
    const ids = useId();

    const domainRegex = /^[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?(\.[a-zA-Z]{2,})+$/;

    const addDomain = () => {
        const domain = inputValue.trim().toLowerCase();
        if (!domain) return;

        if (!domainRegex.test(domain)) {
            setError(t('org.domain_invalid', 'Invalid domain format: "{domain}"', { domain }));
            return;
        }
        if (domains.includes(domain)) {
            setError(t('org.domain_duplicate', 'Domain "{domain}" is already added', { domain }));
            return;
        }

        setError('');
        onChange([...domains, domain]);
        setInputValue('');
        inputRef.current?.focus();
    };

    const removeDomain = (domainToRemove: string) => {
        onChange(domains.filter(d => d !== domainToRemove));
    };

    const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            addDomain();
        }
        if (e.key === 'Backspace' && !inputValue && domains.length > 0) {
            removeDomain(domains[domains.length - 1]);
        }
    };

    return (
        <SettingsGroup
            title={<span id={`${ids}-title`}>{t('org_signin.allowed_domains', 'Allowed domains')}</span>}
            description={t('org_signin.allowed_domains_desc')}
        >
            <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2">
                    <TextField
                        ref={inputRef}
                        type="text"
                        value={inputValue}
                        onChange={(e) => { setInputValue(e.target.value); setError(''); }}
                        onKeyDown={handleKeyDown}
                        aria-labelledby={`${ids}-title`}
                        aria-invalid={error ? true : undefined}
                        aria-describedby={error ? `${ids}-error` : `${ids}-hint`}
                        placeholder={t('org_signin.allowed_domains_placeholder', 'company.com')}
                        className="min-w-[12rem] flex-1"
                    />
                    <Button variant="secondary" icon={Plus} onClick={addDomain} disabled={!inputValue.trim()}>
                        {t('org.add_domain', 'Add domain')}
                    </Button>
                </div>
                {error && (
                    <p id={`${ids}-error`} role="alert" className={cx('m-0 text-[var(--ui-danger)]', TEXT_SM)}>{error}</p>
                )}
                {domains.length > 0 ? (
                    <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0" aria-label={t('org_signin.allowed_domains', 'Allowed domains')}>
                        {domains.map(domain => (
                            <li key={domain} className={CHIP}>
                                {domain}
                                <button
                                    type="button"
                                    onClick={() => removeDomain(domain)}
                                    aria-label={t('org.remove_domain', 'Remove {domain}', { domain })}
                                    className={cx('-mr-1 rounded-full p-0.5 text-[var(--ui-text-subtle)] hover:bg-[var(--ui-bg-hover)] hover:text-[var(--ui-text)]', FOCUS_RING)}
                                >
                                    <X className="size-3" aria-hidden="true" />
                                </button>
                            </li>
                        ))}
                    </ul>
                ) : null}
                <p id={`${ids}-hint`} className={cx(HINT, 'mt-0')}>
                    {t('org_signin.allowed_domains_save_hint', 'Add a domain, then save the page with Save changes.')}
                </p>
            </div>
        </SettingsGroup>
    );
};

// ── Usage bar component ──
interface UsageBarProps {
    label: ReactNode;
    icon: LucideIcon;
    used: number;
    /** null, undefined or -1: unlimited. */
    limit: number | null | undefined;
    unit?: string;
    pctLabel?: string;
    percentOnly?: boolean;
}

/** A usage meter on theme tokens: the accent, the warning colour from 80 %, the error colour from 95 %. */
const UsageBar = ({ label, icon: Icon, used, limit, unit, pctLabel, percentOnly = false }: UsageBarProps) => {
    const isUnlimited = limit === null || limit === undefined || limit === -1;
    const pct = isUnlimited ? 0 : (limit as number) > 0 ? Math.min(100, Math.round((used / (limit as number)) * 100)) : 0;
    const isWarning = pct >= 80 && pct < 95;
    const isCritical = pct >= 95;
    const barColor = isCritical ? 'bg-[var(--ui-danger)]' : isWarning ? 'bg-[var(--ui-warning)]' : 'bg-[var(--ui-primary)]';

    const formatValue = (val: number | null | undefined) => {
        if (val === null || val === undefined || val === -1) return '∞';
        if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
        if (val >= 1_000) return `${(val / 1_000).toFixed(1)}K`;
        return val.toLocaleString();
    };

    return (
        <div className="space-y-1.5">
            <div className="flex items-center justify-between">
                <div className={cx('flex items-center gap-2 font-medium text-[var(--ui-text)]', TEXT_MD)}>
                    <Icon className="size-4 text-[var(--ui-text-muted)]" strokeWidth={1.75} aria-hidden="true" />
                    {label}
                </div>
                {!percentOnly && (
                    <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>
                        {formatValue(used)}{unit ? ` ${unit}` : ''} / {formatValue(limit)}{unit ? ` ${unit}` : ''}
                    </span>
                )}
            </div>
            <div className="h-2 rounded-full bg-[var(--ui-bg-subtle)] overflow-hidden">
                <div
                    className={`h-full rounded-full transition-all duration-500 ${isUnlimited ? 'bg-transparent' : barColor}`}
                    style={{ width: isUnlimited ? '0%' : `${pct}%` }}
                />
            </div>
            {!isUnlimited && (
                <div className="flex justify-end">
                    <span className={cx('font-medium', TEXT_XS, isCritical ? 'text-[var(--ui-danger)]' : isWarning ? 'text-[var(--ui-warning)]' : 'text-[var(--ui-text-muted)]')}>
                        {pctLabel || `${pct}% used`}
                    </span>
                </div>
            )}
        </div>
    );
};

export { currencySym, Field, SECTION_DESC, SECTION_HEADING, Skeleton, AUTH_METHODS, SECTIONS, AllowedDomainsEditor, UsageBar };
