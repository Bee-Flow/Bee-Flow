/**
 * The "when a new email arrives" settings, built once for both places that start an
 * agent from mail: the Cowork composer's "How often?" sheet and the agent editor's
 * Triggers popover.
 *
 * Provider (only the mail apps the account can use), the Outlook mailbox (own or
 * shared), which Outlook mails (every new one, a category, a folder) and a few optional filters. It holds no state of its own: the caller owns
 * the trigger and this edits it.
 */
import { useState } from 'react';
import { useCoworkMailProvidersQuery } from '@/api/queries/coworkReads';
import { Summary } from '@/ui/Summary';
import { useTranslation } from '@/hooks/useTranslation';
import OutlookMailboxPicker from '@/components/automation/Builder/flow/settings/outlookMailbox/OutlookMailboxPicker';
import { MAIL_PROVIDERS, isMailTriggerReady, normaliseMailTrigger } from './mailTrigger';
import { MailboxChoice } from './MailSource';
import MailSelectionField from './MailSelectionField';
import type { MailProvider, MailTrigger, MailTriggerFilter } from '@/api/cowork.types';

interface MailTriggerPanelProps {
    value: MailTrigger;
    onChange: (next: MailTrigger) => void;
    disabled?: boolean;
}

const FIELD = 'w-full px-2.5 py-1.5 rounded-lg border bg-[var(--bg-card)] text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--accent-primary)] [border-color:var(--border-subtle)]!';
const LABEL = 'block text-[11px] mb-1 text-[var(--text-tertiary)]';

type TriggerInput = Omit<MailTriggerPanelProps, 'value'> & { value: MailTrigger | null };

export function useMailAccess(trigger: MailTrigger | null, enabled = true, supported: readonly MailProvider[] = MAIL_PROVIDERS) {
    const query = useCoworkMailProvidersQuery(enabled);
    const providers = supported.filter(p => query.isSuccess && query.data?.includes(p));
    const selected = providers.find(p => p === trigger?.provider);
    const ready = !!selected && !query.isFetching && isMailTriggerReady(trigger);
    return { query, providers, selected, ready, fixed: supported.length === 1 && !!selected, refresh: () => { void query.refetch(); } };
}

export function MailAccessNotice({ access }: { access: ReturnType<typeof useMailAccess> }) {
    const { query } = access;
    const { t } = useTranslation();
    if (query.isPending) return <p role="status" data-testid="mail-trigger-loading" className={LABEL}>{t('cowork_routines.mail.loading', 'Checking mailboxes…')}</p>;
    return <div role="status" data-testid="mail-trigger-none" className="px-3 py-2 text-[13px] text-[var(--ui-text-muted)]">
        {query.isError
            ? t('cowork_routines.mail.error', 'Bee could not check which mailboxes you can use.')
            : t('cowork_guide.mail_unavailable', 'I cannot use a mailbox for this assignment. Check your mailbox under Settings, Connections and your access to it in Cowork, or change your request.')}
        {' '}<button type="button" className="font-medium underline" disabled={query.isFetching} onClick={access.refresh}>{t('cowork_task.retry', 'Try again')}</button>
    </div>;
}

export default function MailTriggerPanel(props: TriggerInput) {
    const access = useMailAccess(props.value);
    return <MailTriggerEditor {...props} access={access} />;
}

/** Never switch a saved or in-progress filter on a background refresh. Only the owner may pick its replacement. */
export function MailTriggerEditor({ access, value, onChange, disabled = false }: TriggerInput & { access: ReturnType<typeof useMailAccess> }) {
    const { t } = useTranslation();
    const { providers, selected } = access;
    if (!providers.length) return <MailAccessNotice access={access} />;
    return (
        <div className="space-y-2.5 px-3 py-2" data-testid="mail-trigger-panel">
            {value && !selected && <p role="status" className="text-[13px] text-[var(--ui-text-muted)]">{t('cowork_routines.mail.lost', 'The previous mailbox is unavailable. Reconnect it or choose another one and check its filters.')}</p>}
            {!access.fixed && <MailboxChoice providers={providers} selected={selected} disabled={disabled}
                onSelect={provider => onChange(normaliseMailTrigger({ provider, event: 'mail.new', filter: value?.filter }))} />}
            {selected && value && <MailTriggerFields value={value} onChange={onChange} disabled={disabled} compact={access.fixed} />}
        </div>
    );
}

function MailTriggerFields({ value, onChange, disabled = false, compact }: MailTriggerPanelProps & { compact: boolean }) {
    const { provider, filter = {} } = value;
    const setFilter = (key: keyof MailTriggerFilter, next: unknown) => {
        const merged: MailTriggerFilter = { ...filter };
        if (next === undefined || (next === '' && key !== 'mailbox')) delete merged[key];
        else (merged as Record<string, unknown>)[key] = next;
        onChange({ ...value, filter: merged });
    };

    return (
        <>
            {provider === 'msgraph' && (
                <OutlookMailboxPicker
                    value={filter.mailbox}
                    onChange={(next) => setFilter('mailbox', next)}
                    polled requireSharedAddress disabled={disabled}
                />
            )}
            {provider === 'msgraph' && (
                <MailSelectionField
                    filter={filter}
                    disabled={disabled}
                    onSelection={(next) => {
                        const { category: _c, folder: _f, ...rest } = filter;
                        onChange({ ...value, filter: { ...rest, ...next } });
                    }}
                />
            )}
            {compact
                ? <ExtraFilters provider={provider} filter={filter} disabled={disabled} setFilter={setFilter} />
                : <FilterFields provider={provider} filter={filter} disabled={disabled} setFilter={setFilter} />}
        </>
    );
}

interface FilterFieldsProps {
    provider: MailProvider;
    filter: MailTriggerFilter;
    disabled: boolean;
    setFilter: (key: keyof MailTriggerFilter, next: unknown) => void;
}

/** A copied label must show any existing conditions even before the owner edits them. */
function ExtraFilters(props: FilterFieldsProps) {
    const { t } = useTranslation();
    const active = [props.filter.from, props.filter.subjectContains].filter(value => value?.trim());
    const [expanded, setExpanded] = useState(active.length > 0);
    return (
        <details open={expanded} onToggle={event => setExpanded(event.currentTarget.open)} className="space-y-2.5">
            <Summary className="min-h-9 text-[13px] text-[var(--text-secondary)]">
                {t('cowork_routines.mail.filters', 'Filter by sender or subject')}
                {active.length > 0 && <span>({active.length})</span>}
            </Summary>
            <FilterFields {...props} />
        </details>
    );
}

function FilterFields({ provider, filter, disabled, setFilter }: FilterFieldsProps) {
    const { t } = useTranslation();
    return (
        <>
            <div>
                <label className={LABEL} htmlFor="mail-trigger-from">{t('cowork.mail_trigger.from', 'From contains (optional)')}</label>
                <input
                    id="mail-trigger-from"
                    type="text"
                    value={filter.from || ''}
                    disabled={disabled}
                    onChange={(e) => setFilter('from', e.target.value)}
                    placeholder="boss@example.com"
                    className={FIELD}
                />
            </div>
            <div>
                <label className={LABEL} htmlFor="mail-trigger-subject">{t('cowork.mail_trigger.subject', 'Subject contains (optional)')}</label>
                <input
                    id="mail-trigger-subject"
                    type="text"
                    value={filter.subjectContains || ''}
                    disabled={disabled}
                    onChange={(e) => setFilter('subjectContains', e.target.value)}
                    className={FIELD}
                />
            </div>
            {provider === 'gmail' && (
                <div>
                    <label className={LABEL} htmlFor="mail-trigger-label">{t('cowork.mail_trigger.label', 'Gmail label id (optional)')}</label>
                    <input
                        id="mail-trigger-label"
                        type="text"
                        value={filter.labelIds?.[0] || ''}
                        disabled={disabled}
                        onChange={(e) => setFilter('labelIds', e.target.value ? [e.target.value] : undefined)}
                        className={FIELD}
                    />
                </div>
            )}
        </>
    );
}
