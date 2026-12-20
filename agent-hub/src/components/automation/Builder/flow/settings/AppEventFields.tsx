import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import { localizedSources } from '../eventNames';
import { selectableSources, type TriggerEvent } from '@/api/queries/automation/triggerCatalog';
import EventSourceIcon from '../EventSourceIcon';
import TriggerProviderPicker from '../TriggerProviderPicker';
import { FormRow, inputClass } from './formPrimitives';
import { FILTER_FORM_BY_KEY } from './triggerFilters';
import { OutlookMailNewFilterFields } from './outlookMailbox/OutlookMailNewFilterFields';
import type { AppEventFieldsProps } from './triggerEditors.types';
import type { FilterFieldsProps } from './triggerFilters.types';
import { useTranslation } from '@/hooks/useTranslation';

// Labels for providers that can appear in SAVED configs but are absent from
// the dynamic catalog list (hidden, e.g. github; or availability revoked).
// Fallback for anything else: the raw id. Never used to LIST a provider.
const LEGACY_PROVIDER_LABELS: Record<string, string> = {
    'gmail': 'Gmail',
    'google-calendar': 'Google Calendar',
    'google-drive': 'Google Drive',
    'nextcloud': 'Nextcloud',
    'support': 'Support Inbox',
    'msgraph': 'Microsoft 365 (Outlook)',
    'sharepoint': 'SharePoint',
    'github': 'GitHub',
};


function useEventSelection({ draft, set, catalog }: AppEventFieldsProps) {
    const { t } = useTranslation();
    const definitions = localizedSources(catalog, t);
    const sources = selectableSources(definitions);
    const provider = draft.appProvider || '';
    const event = draft.appEventName || '';
    const current = definitions.find(source => source.id === provider);
    const events = sources.find(source => source.id === provider)?.events || [];
    const selected = events.find(option => option.id === event);
    const previous = current?.events.find(option => option.id === event);
    const choose = (app: string, next: string) => {
        if (app === provider && event === next) return;
        if (!sources.some(p => p.id === app && p.events.some(option => option.id === next))) return;
        set('appProvider', app);
        set('appEventName', next);
        set('filter', {});
    };
    return { sources, provider, event, current, events, selected, previous, choose };
}

type Selection = ReturnType<typeof useEventSelection>;

function SourceButton({ selection }: { selection: Selection }) {
    const { sources, provider, current, event, choose } = selection;
    const [open, setOpen] = useState(false);
    const { t } = useTranslation();
    const name = current?.label || LEGACY_PROVIDER_LABELS[provider] || provider;
    const title = provider ? name : t('automations.trigger_editors.choose_app', 'Choose an app…');
    const unavailable = !!provider && !current;
    return (
        <FormRow label={t('automations.trigger_editors.app', 'App')}>
            <button
                type="button" onClick={() => setOpen(true)} disabled={!sources.length}
                aria-haspopup="dialog" aria-expanded={open}
                className={`${inputClass()} flex items-center gap-2 text-left hover:bg-[var(--bg-tertiary)]`}
            >
                {provider && <EventSourceIcon id={provider} />}
                <span className="truncate flex-1">
                    {title}{unavailable && ` ${t('automations.trigger_editors.unavailable', '(not available)')}`}
                </span>
                <span className="sr-only">{t('automations.trigger_editors.choose_the_app_to_trigger_on', 'Choose the app to trigger on')}</span>
                <ChevronDown aria-hidden size={14} className="shrink-0 text-[var(--text-secondary)]" />
            </button>
            {open && (
                <TriggerProviderPicker providers={sources} selected={provider} selectedEvent={event} onPick={choose} onClose={() => setOpen(false)} />
            )}
            {unavailable && (
                <p role="status" className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">
                    {t('automations.trigger_editors.unavailable_app', 'This app is unavailable. We kept your settings. Restore access or choose another app before going live.')}
                </p>
            )}
        </FormRow>
    );
}

function EventSelect({ selection }: { selection: Selection }) {
    const { provider, event, current, events, selected, previous, choose } = selection;
    const { t } = useTranslation();
    const missing = !!event && !selected;
    return (
        <FormRow label={t('automations.trigger_editors.event', 'Event')}>
            <select value={event} disabled={!events.length} onChange={e => choose(provider, e.target.value)} className={inputClass()}>
                {!event && <option value="" disabled>{t('automations.trigger_editors.choose_event', 'Choose an event…')}</option>}
                {missing && <option disabled value={event}>{previous?.label || event} {t('automations.trigger_editors.unavailable', '(not available)')}</option>}
                {events.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
            </select>
            {missing && current && (
                <p role="status" className="text-xs mt-1 leading-relaxed text-[var(--text-secondary)]">
                    {previous?.deliverability === 'connector'
                        ? t('automations.trigger_editors.connector_required', 'This event needs a connector that is unavailable. Choose another event to start runs.')
                        : t('automations.trigger_editors.unavailable_event', 'You cannot use this event right now. Check access or choose another event.')}
                </p>
            )}
        </FormRow>
    );
}

function ListFilter({ filter, setFilter }: FilterFieldsProps) {
    const { t } = useTranslation();
    return <>
        <p className="text-xs text-[var(--text-secondary)]">{t('automation_actions.sites.ids', 'Use Get site with the site URL, then List lists to find the IDs. The first check skips existing items. Later checks report the latest state of each new or edited item.')}</p>
        <FormRow label={t('automation_actions.sites.site_id', 'SharePoint site ID')} required>
            <input className={inputClass()} value={filter.siteId ?? ''} maxLength={512}
                onChange={e => setFilter('siteId', e.target.value.trim() || undefined)} />
        </FormRow>
        <FormRow label={t('automation_actions.sites.list_id', 'SharePoint list ID')} required>
            <input className={inputClass()} value={filter.listId ?? ''} maxLength={512}
                onChange={e => setFilter('listId', e.target.value.trim() || undefined)} />
        </FormRow>
        <p className="text-xs text-[var(--text-secondary)]">{t('automation_actions.sites.prevent_loop', 'When writing back to this list, add a condition first to skip items you already processed.')}</p>
    </>;
}

/** Only mount editors that can read source data after the exact event is available. */
function EventFilters({ draft, setNested, selectedEvent }: Pick<AppEventFieldsProps, 'draft' | 'setNested'> & { selectedEvent: TriggerEvent }) {
    const { t } = useTranslation();
    const provider = draft.appProvider;
    const event = selectedEvent.id;
    const setF = (k: string, v: unknown) => setNested('filter', k, v);
    const filter = draft.filter || {};
    const FilterForm = FILTER_FORM_BY_KEY[`${provider}.${event}`] || null;
    return (
        <>
            {FilterForm && <FilterForm filter={filter} setFilter={setF} />}
            {/* Whose events start it (#191). Off by default: a colleague's event
                only arrives after the server checked, as this automation's owner,
                that they can see the room / board / table / form / file / calendar. */}
            {selectedEvent.colleagues === true && (
                <FormRow label={t('nc_trigger_scope.label', 'Colleagues')} hint={t('nc_trigger_scope.hint', 'Off: only what you do yourself starts this automation. On: a colleague\'s message, card, row, form submission, file change or calendar event starts it too, but only when it is about a room, board, table, form, file or calendar you can see in Nextcloud yourself.')}>
                    <label className="inline-flex items-center gap-2 text-sm">
                        <input type="checkbox" checked={filter.includeColleagues === true} onChange={(e) => setF('includeColleagues', e.target.checked || undefined)} />
                        {t('nc_trigger_scope.include_colleagues', 'Also react to events of colleagues')}
                    </label>
                </FormRow>
            )}
            {/* Outlook "New email": which inbox it watches. Kept out of FILTER_FORM_BY_KEY,
                whose map the phone's flow editor ports one to one (mobile has no picker yet). */}
            {provider === 'msgraph' && event === 'mail.new' && <OutlookMailNewFilterFields filter={filter} setFilter={setF} />}
            {provider === 'sharepoint' && event === 'list.item.changed' && <ListFilter filter={filter} setFilter={setF} />}
        </>
    );
}

export function AppEventFields(props: AppEventFieldsProps) {
    const { t } = useTranslation();
    const selection = useEventSelection(props);
    if (!selection.provider && !selection.sources.length) {
        return (
            <p role="status" className="text-xs leading-relaxed text-[var(--text-secondary)]">
                {t('automations.trigger_editors.no_sources', 'No event sources are available to you yet. Check your connections and app access.')}
            </p>
        );
    }
    return (
        <>
            <SourceButton selection={selection} />
            {selection.provider && <EventSelect selection={selection} />}
            {selection.selected && <EventFilters draft={props.draft} setNested={props.setNested} selectedEvent={selection.selected} />}
        </>
    );
}
