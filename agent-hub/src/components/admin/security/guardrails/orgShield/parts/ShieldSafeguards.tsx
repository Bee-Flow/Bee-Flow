import { useId, useState, type ReactNode } from 'react';
import { ChevronDown, Globe2, ListFilter, Search, ShieldAlert, type LucideIcon } from 'lucide-react';
import { PolicyLock, PolicyToggle } from '@/components/admin/privacyCompliance/PolicyControls';
import type { TranslateFn } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Select, TextField } from '@/ui/fields';
import { cx, FOCUS_RING_INSET, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { MAX_TRUSTED_HOSTS, validModelHostname, type FailureMode, type SafeguardFields } from '../safeguardFields';
import type useOrgShield from '../useOrgShield';

type Shield = ReturnType<typeof useOrgShield>;
type Update = (patch: Partial<SafeguardFields>) => void;

interface SectionProps {
    fields: SafeguardFields;
    update: Update;
    disabled: boolean;
    t: TranslateFn;
}

export default function ShieldSafeguards({ shield, disabled, t }: { shield: Shield; disabled: boolean; t: TranslateFn }) {
    function update(patch: Partial<SafeguardFields>) {
        shield.fields.setSafeguards(current => ({ ...current, ...patch }));
    }
    const props = { fields: shield.fields.safeguards, disabled, update, t };
    return (
        <>
            <Disclosure icon={ListFilter} count={props.fields.collectionIds.length} title={t('privacy_compliance.pattern_title', 'Pattern rules')}>
                <PatternRules {...props} collections={shield.patternCollections} />
            </Disclosure>
            <Disclosure icon={ShieldAlert} title={t('privacy_compliance.incomplete', 'Incomplete checks')}>
                <CheckFailures {...props} />
            </Disclosure>
            <Disclosure icon={Globe2} count={props.fields.dlpAllowlistedHosts.length} title={t('privacy_compliance.trusted_title', 'Trusted model hosts')}>
                <TrustedHosts {...props} />
            </Disclosure>
            <SearchCategories {...props} shield={shield} />
        </>
    );
}

export function Disclosure({ title, icon: Icon, count, children }: { title: string; icon: LucideIcon; count?: number; children: ReactNode }) {
    return (
        <details
            className="group border-t border-[var(--ui-border)] last:rounded-b-[inherit]"
            onToggle={event => {
                // Reveal the expanded controls without moving focus off the summary.
                if (event.currentTarget.open) event.currentTarget.scrollIntoView?.({ block: 'nearest' });
            }}
        >
            <summary className={cx(
                'flex min-h-14 cursor-pointer list-none items-center gap-3 px-4 py-2 font-medium text-[var(--ui-text)] sm:px-5 [&::-webkit-details-marker]:hidden',
                'hover:bg-[var(--ui-bg-hover)] group-open:bg-[var(--ui-info-soft)] group-open:font-semibold rounded-b-[inherit] group-open:rounded-b-none',
                TEXT_MD, FOCUS_RING_INSET,
            )}>
                <Icon size={17} aria-hidden="true" className="shrink-0 text-[var(--ui-text-muted)] group-open:text-[var(--ui-info)]" />
                {title}
                {!!count && <span className={cx('rounded-full bg-[var(--ui-bg-subtle)] px-2 py-0.5 tabular-nums text-[var(--ui-text-muted)]', TEXT_XS)}>{count}</span>}
                <ChevronDown size={16} aria-hidden="true" className="ml-auto shrink-0 text-[var(--ui-text-muted)] group-open:rotate-180" />
            </summary>
            <div className={cx('flex min-w-0 flex-col gap-3 p-4 text-[var(--ui-text)] sm:px-5', TEXT_MD)}>{children}</div>
        </details>
    );
}

function Hint({ children }: { children: ReactNode }) {
    return <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{children}</p>;
}

function PatternRules({ fields, collections, update, disabled, t }: SectionProps & { collections: Shield['patternCollections'] }) {
    const { action, scope, collectionIds } = fields;
    const actionId = useId();
    return (
        <>
            <fieldset className="m-0 min-w-0 border-0 p-0">
                <legend className="font-semibold">{t('privacy_compliance.rule_sets', 'Pattern collections')}</legend>
                {!collections.available && <Hint>{t('shield_safeguards.collection_list_unknown', 'This server did not send the list of available collections.')}</Hint>}
                {collections.available && !collections.choices.length && (
                    <Hint>{t('privacy_compliance.no_rules', 'No pattern collections have been configured on this server.')}</Hint>
                )}
                {collections.choices.map(({ id, name, invalid }) => {
                    const chosen = collectionIds.includes(id);
                    return (
                        <PolicyToggle key={id}
                            title={name || t('shield_safeguards.unavailable_collection', 'Unavailable collection ({id})', { id })}
                            description={invalid ? t('privacy_compliance.rule_invalid', 'A collection or a rule has changed. Remove it or have it repaired before activating this policy.') : undefined}
                            checked={chosen} disabled={disabled || (invalid && !chosen)}
                            onChange={checked => update({ collectionIds: settingList(collectionIds, id, checked) })}
                        />
                    );
                })}
            </fieldset>
            <label htmlFor={actionId} className="block font-semibold">{t('privacy_compliance.match_action', 'When a pattern matches')}</label>
            <Select id={actionId} value={action} disabled={disabled} className="min-h-11" wrapperClassName="w-full max-w-full"
                onChange={event => update({ action: event.target.value === 'redact' ? 'redact' : 'delete' })}>
                <option value="delete">{t('shield_safeguards.block_match', 'Block')}</option>
                <option value="redact">{t('shield_safeguards.redact_match', 'Redact')}</option>
            </Select>
            <fieldset className="m-0 min-w-0 border-0 p-0">
                <legend className="font-semibold">{t('privacy_compliance.pattern_direction', 'Which messages to check')}</legend>
                <Hint>{t('privacy_compliance.pattern_hint', 'These choices also control AI checks in automations. Individual agent rules can still run.')}</Hint>
                <PolicyToggle title={t('privacy_compliance.incoming', 'Messages to the AI')} checked={scope.userInput}
                    disabled={disabled} onChange={userInput => update({ scope: { ...scope, userInput } })} />
                <PolicyToggle title={t('privacy_compliance.outgoing', 'Replies from the AI')} checked={scope.agentOutput}
                    disabled={disabled} onChange={agentOutput => update({ scope: { ...scope, agentOutput } })} />
            </fieldset>
        </>
    );
}

function settingList(list: readonly string[], id: string, checked: boolean) {
    return checked ? [...new Set([...list, id])] : list.filter(value => value !== id);
}

function CheckFailures({ fields, update, disabled, t }: SectionProps) {
    return (
        <>
            <Hint>{t('shield_safeguards.unreadable_policy', 'Bee Flow holds back content if it cannot verify the organisation’s policy.')}</Hint>
            <FailureChoice title={t('shield_safeguards.detector_failure', 'Personal data detector')}
                value={fields.piiFailureMode} disabled={disabled} onChange={piiFailureMode => update({ piiFailureMode })}
                stop={t('shield_safeguards.stop_sending', 'Stop sending (default)')}
                allow={t('shield_safeguards.continue_incomplete', 'Allow sending after an incomplete check')}
                warning={t('privacy_compliance.risk_waive', 'The detector can let unchecked messages through if it fails.')} />
            <FailureChoice title={t('shield_safeguards.notebook_failure', 'Notebook AI')}
                value={fields.dlpFailureMode} disabled={disabled} onChange={dlpFailureMode => update({ dlpFailureMode })}
                stop={t('shield_safeguards.stop_notebook', 'Stop Notebook AI (default)')}
                allow={t('shield_safeguards.continue_notebook', 'Allow Notebook AI to continue')}
                warning={t('shield_safeguards.notebook_warning', 'Notebook content may reach the model without a complete check.')} />
            <FailureChoice title={t('shield_safeguards.upload_failure', 'Oversized uploads')}
                value={fields.attachmentLargeInputPolicy} disabled={disabled}
                onChange={attachmentLargeInputPolicy => update({ attachmentLargeInputPolicy })}
                stop={t('shield_safeguards.block_large', 'Block oversized uploads')}
                allow={t('shield_safeguards.use_checked_pages', 'Use checked pages (default)')}
                warning={t('privacy_compliance.risk_upload', 'Uploads use only checked pages. Automations may continue with partially checked content.')} />
        </>
    );
}

function FailureChoice({ title, value, disabled, onChange, stop, allow, warning }: {
    title: string;
    value: FailureMode;
    disabled: boolean;
    onChange: (mode: FailureMode) => void;
    stop: string;
    allow: string;
    warning: string;
}) {
    const id = useId();
    const warningId = id + '-warning';
    return (
        <div className="space-y-1">
            <label htmlFor={id} className="block font-semibold">{title}</label>
            <Select id={id} value={value} disabled={disabled} className="min-h-11" wrapperClassName="w-full max-w-full"
                aria-describedby={value === 'fail_open' ? warningId : undefined}
                onChange={event => onChange(event.target.value === 'fail_open' ? 'fail_open' : 'fail_closed')}>
                <option value="fail_closed">{stop}</option>
                <option value="fail_open">{allow}</option>
            </Select>
            {value === 'fail_open' && <p id={warningId} className={cx('m-0 text-[var(--warning-ink)]', TEXT_SM)}>{warning}</p>}
        </div>
    );
}

function TrustedHosts({ fields, update, disabled, t }: SectionProps) {
    const [value, setValue] = useState('');
    const [error, setError] = useState('');
    const id = useId();
    const hosts = fields.dlpAllowlistedHosts;
    const limit = hosts.length >= MAX_TRUSTED_HOSTS;
    function add() {
        const hostname = value.trim().toLowerCase();
        if (!hostname || disabled || limit) return;
        if (!validModelHostname(hostname)) {
            setError(t('privacy_compliance.trusted_invalid', 'Use a full hostname with an optional port. URLs, wildcards and public suffixes are not allowed.'));
            return;
        }
        if (hosts.some(existing => existing.toLowerCase() === hostname)) {
            setError(t('shield_safeguards.host_duplicate', 'This host is already in the list.'));
            return;
        }
        update({ dlpAllowlistedHosts: [...hosts, hostname] });
        setValue('');
        setError('');
    }
    return (
        <>
            <Hint>{t('privacy_compliance.trusted_hint', 'External-only checks skip these hosts and their subdomains on the same port. Checking all models still includes them.')}</Hint>
            <TrustedHostList hosts={hosts} disabled={disabled} t={t}
                onRemove={hostname => update({ dlpAllowlistedHosts: hosts.filter(value => value !== hostname) })} />
            <label htmlFor={id} className="block font-semibold">{t('privacy_compliance.trusted_value', 'Model hostname')}</label>
            <div className="flex flex-wrap items-start gap-2">
                <TextField id={id} value={value} disabled={disabled || limit} className="min-h-11 w-full sm:w-auto sm:flex-1"
                    aria-invalid={!!error} aria-describedby={error ? id + '-error' : undefined}
                    onChange={event => { setValue(event.target.value); setError(''); }}
                    onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); add(); } }} />
                <Button variant="secondary" className="min-h-11!" disabled={disabled || limit || !value.trim()} onClick={add}>
                    {t('shield_safeguards.add_host', 'Add host')}
                </Button>
            </div>
            {error && <p id={id + '-error'} className="m-0 text-[var(--error-ink)]" role="alert">{error}</p>}
            {limit && <Hint>{t('privacy_compliance.trusted_many', 'You can add up to 50 hosts.')}</Hint>}
        </>
    );
}

function TrustedHostList({ hosts, disabled, onRemove, t }: {
    hosts: string[];
    disabled: boolean;
    onRemove: (hostname: string) => void;
    t: TranslateFn;
}) {
    if (!hosts.length) return null;
    return (
        <ul className="m-0 list-none space-y-1 p-0">
            {[...new Set(hosts)].map(host => (
                <li key={host} className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--ui-border)]">
                    <span className="min-w-0 [overflow-wrap:anywhere]">{host}</span>
                    <Button variant="ghost" className="min-h-11!" disabled={disabled}
                        aria-label={t('shield_safeguards.remove_host', 'Remove {host}', { host })}
                        onClick={() => onRemove(host)}>{t('common.remove', 'Remove')}</Button>
                </li>
            ))}
        </ul>
    );
}

function SearchCategories({ fields, shield, update, disabled, t }: SectionProps & { shield: Shield }) {
    const title = t('privacy_compliance.search_title', 'Search categories');
    if (!shield.capabilities.web_search_guard) {
        return <Disclosure icon={Search} title={title}><PolicyLock title={title} /></Disclosure>;
    }
    const list = fields.webSearchGuardPiiCategories;
    const choices = shield.categories.map(({ id, label }) => ({ id, label }));
    if (shield.capabilities.custom_data_types) choices.push(...shield.fields.customDataTypes
        .filter(type => type.status !== 'invalid').map(type => ({ id: type.id, label: type.name })));
    const editable = new Set(choices.map(choice => choice.id));
    const selected = list.filter(id => editable.has(id)).length;

    return (
        <Disclosure icon={Search} title={title} count={selected}>
            <Hint>{t('privacy_compliance.search_help', 'Choose the data types to keep out of web searches and additional agent tool calls. An empty list follows the detection categories.')}</Hint>
            <p className="m-0 font-medium" role="status">{selected
                ? t('privacy_compliance.search_count', '{n} selected', { n: selected })
                : t('privacy_compliance.search_using', 'Same as detection')}</p>
            <Button className="h-auto! min-h-11! self-start py-2 whitespace-normal!" variant="secondary" disabled={disabled || !selected}
                onClick={() => update({ webSearchGuardPiiCategories: shield.capabilities.custom_data_types ? [] : list.filter(id => !editable.has(id)) })}>
                {t('privacy_compliance.search_default', 'Use detection categories')}
            </Button>
            <fieldset className="m-0 min-w-0 border-0 p-0">
                <legend className="font-semibold">{t('shield_safeguards.choose_categories', 'Choose categories')}</legend>
                {choices.map(({ id, label }) => (
                    <PolicyToggle key={id} title={label} checked={list.includes(id)} disabled={disabled}
                        onChange={checked => update({ webSearchGuardPiiCategories: settingList(list, id, checked) })} />
                ))}
            </fieldset>
        </Disclosure>
    );
}
