import { Check, Search, X } from 'lucide-react';
import { useId, useRef, useState, type KeyboardEvent } from 'react';
import type { EventProvider, TriggerEvent } from '@/api/queries/automation/triggerCatalog';
import EventSourceIcon from './EventSourceIcon';
import Modal from '@/components/shared/Modal';
import { useTranslation } from '@/hooks/useTranslation';

interface TriggerProviderPickerProps {
    providers: EventProvider[];
    selected?: string;
    selectedEvent?: string;
    onPick: (provider: string, event: string) => void;
    onClose: () => void;
}

/** An event search narrows both panes, including the pending choice. */
function searchSources(providers: EventProvider[], search: string) {
    const query = search.trim().toLowerCase();
    if (!query) return providers;
    function matches(item: EventProvider | TriggerEvent) {
        return item.label.toLowerCase().includes(query) || item.id.toLowerCase().includes(query);
    }
    return providers.flatMap(source => {
        if (matches(source)) return [source];
        const events = source.events.filter(matches);
        return events.length ? [{ ...source, events }] : [];
    });
}

interface SourceListProps {
    providers: EventProvider[];
    selected?: string;
    active?: string;
    onChange: (id: string) => void;
}

function SourceList({ providers, selected, active, onChange }: SourceListProps) {
    const { t } = useTranslation();
    const list = useRef<HTMLDivElement>(null);
    function navigate(e: KeyboardEvent) {
        if (e.altKey || e.metaKey || e.ctrlKey || !providers.length) return;
        const index = providers.findIndex(p => p.id === active);
        const last = providers.length - 1;
        const at: Record<string, number> = {
            ArrowDown: Math.min(index + 1, last), ArrowUp: Math.max(index - 1, 0), Home: 0, End: last,
        };
        const next = at[e.key];
        if (typeof next !== 'number') return;
        e.preventDefault();
        onChange(providers[next].id);
        list.current?.querySelectorAll<HTMLButtonElement>('[role="option"]')[next]?.focus();
    }
    return (
        <div
            ref={list} tabIndex={-1} role="listbox" aria-label={t('automations.trigger_provider_picker.apps', 'Apps')}
            onKeyDown={navigate} className="min-h-0 flex-1 overflow-y-auto p-2 custom-scrollbar space-y-1"
        >
            {providers.map(app => (
                <button
                    key={app.id} type="button" role="option" aria-selected={active === app.id}
                    aria-current={app.id === selected ? true : undefined}
                    tabIndex={active === app.id ? 0 : -1} onClick={() => onChange(app.id)}
                    className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-left text-sm transition
                        focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)] hover:bg-[var(--bg-tertiary)]
                        aria-selected:bg-[var(--bg-card)] aria-selected:font-semibold aria-selected:shadow-xs aria-selected:ring-1 aria-selected:ring-inset aria-selected:ring-[var(--border-default)]"
                >
                    <EventSourceIcon id={app.id} />
                    <span className="min-w-0 wrap-anywhere flex-1">{app.label}</span>
                    {app.id === selected && (
                        <span aria-hidden title={t('automations.trigger_provider_picker.currently_used', 'currently used')}>
                            <Check size={15} className="text-[var(--accent-primary)]" />
                        </span>
                    )}
                </button>
            ))}
        </div>
    );
}

interface EventsProps {
    provider: EventProvider;
    selected?: string;
    onChange: (event: string) => void;
}

function Events({ provider, selected, onChange }: EventsProps) {
    const { t } = useTranslation();
    const group = useId();
    return (
        <div className="min-h-0 flex-1 overflow-y-auto p-4 custom-scrollbar">
            <h3 className="flex items-center gap-2 font-semibold text-base wrap-anywhere">
                <EventSourceIcon id={provider.id} size={23} />
                {provider.label}
            </h3>
            <fieldset className="mt-3 min-w-0 flex flex-col gap-1.5">
                <legend className="mb-3 text-[13px] text-[var(--text-secondary)]">
                    {t('automations.trigger_provider_picker.choose_event', 'Which event should start this automation?')}
                </legend>
                {provider.events.map(event => (
                    <label
                        key={event.id}
                        className="flex cursor-pointer items-center gap-3 rounded-lg border border-[var(--border-default)] text-sm p-3
                            has-checked:border-[var(--accent-primary)] has-checked:bg-[color-mix(in_srgb,var(--accent-primary)_6%,var(--bg-card))]
                            hover:bg-[var(--bg-tertiary)] focus-within:outline-2 focus-within:outline-[var(--focus-ring)]"
                    >
                        <input
                            type="radio" name={group} value={event.id} checked={event.id === selected}
                            className="size-4 shrink-0 accent-[var(--accent-primary)]" onChange={() => onChange(event.id)}
                        />
                        <span className="min-w-0 wrap-anywhere">{event.label}</span>
                    </label>
                ))}
            </fieldset>
        </div>
    );
}

function usePendingEvent({ providers, selected, selectedEvent }: TriggerProviderPickerProps) {
    const [search, setSearch] = useState('');
    const [focusId, setFocusId] = useState(selected);
    const [choice, setChoice] = useState({ provider: selected, event: selectedEvent });
    const visible = searchSources(providers, search);
    const current = visible.find(p => p.id === focusId) || visible[0];
    const pending = choice.provider === current?.id ? choice.event : undefined;
    const event = current?.events.length === 1 ? current.events[0] : current?.events.find(e => e.id === pending);
    const unchanged = current?.id === selected && event?.id === selectedEvent;
    const pick = (id: string) => setChoice({ provider: current?.id, event: id });
    return { search, setSearch, current, setFocusId, visible, event, pick, unchanged };
}

/** Confirm the provider and event together. Cancel never edits the underlying draft. */
export default function TriggerProviderPicker(props: TriggerProviderPickerProps) {
    const { t } = useTranslation();
    const { onPick, onClose, selected } = props;
    const searchRef = useRef<HTMLInputElement>(null);
    const { search, setSearch, current, setFocusId, visible, event, pick, unchanged } = usePendingEvent(props);
    const title = t('automations.trigger_provider_picker.pick_source', 'Choose an app and event');
    const compact = props.providers.length <= 4 && props.providers.every(source => source.events.length <= 4);
    const confirm = () => {
        if (!current || !event || unchanged) return;
        onPick(current.id, event.id);
        onClose();
    };
    return (
        <Modal open initialFocus={searchRef} onClose={onClose} variant="bare" size="auto" zIndex={1100} label={title} className="w-full max-w-3xl">
            <div className={`flex flex-col w-full rounded-2xl overflow-hidden border border-[var(--border-default)] bg-[var(--bg-card)] text-[var(--text-primary)] shadow-2xl
                ${compact ? 'h-[min(550px,88dvh)] sm:h-[min(436px,88dvh)]' : 'h-[min(600px,88dvh)]'}`}>
                <div className="px-5 pt-4 pb-3 flex items-center justify-between border-b border-[var(--border-default)]">
                    <h2 className="text-base font-semibold">{title}</h2>
                    <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-[var(--bg-tertiary)]" aria-label={t('automations.trigger_provider_picker.close', 'Close')}>
                        <X size={18} />
                    </button>
                </div>
                <div className="flex flex-col sm:flex-row flex-1 min-h-0 divide-y sm:divide-y-0 sm:divide-x divide-[var(--border-default)]">
                    <div className="flex flex-col min-w-0 min-h-0 h-2/5 sm:h-auto sm:w-[40%] bg-[var(--bg-secondary)]">
                        <div className="relative m-3 mb-1">
                            <Search size={15} aria-hidden className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-secondary)]" />
                            <input
                                type="text" ref={searchRef} value={search} onChange={e => setSearch(e.target.value)}
                                placeholder={t('automations.trigger_provider_picker.search_sources', 'Search apps and events')}
                                aria-label={t('automations.trigger_provider_picker.search_sources', 'Search apps and events')}
                                className="w-full bg-[var(--bg-card)] rounded-lg pl-9 pr-3 py-2 text-sm border border-[var(--border-default)] placeholder:text-[var(--text-secondary)] focus-visible:outline-[var(--focus-ring)]"
                            />
                        </div>
                        {current && <SourceList providers={visible} selected={selected} active={current.id} onChange={setFocusId} />}
                    </div>
                    {current ? <Events key={current.id} provider={current} selected={event?.id} onChange={pick} /> : (
                        <p role="status" className="m-auto text-sm p-5 text-[var(--text-secondary)]">
                            {t('automations.trigger_provider_picker.no_apps_match_that_search', 'No apps match that search.')}
                        </p>
                    )}
                </div>
                <div className="border-t border-[var(--border-default)] px-5 py-3 flex gap-3 items-center justify-end text-sm">
                    <button type="button" onClick={onClose} className="px-3 py-2 rounded-lg hover:bg-[var(--bg-tertiary)]">{t('common.cancel', 'Cancel')}</button>
                    <button
                        type="button" onClick={confirm} disabled={!event || unchanged}
                        className="px-4 py-2 rounded-lg font-medium bg-[var(--accent-primary)] text-[var(--accent-primary-fg)] hover:opacity-90 disabled:opacity-50 wrap-anywhere"
                    >
                        {current ? t('automations.trigger_provider_picker.use_app', 'Use {app}', { app: current.label })
                            : t('automations.trigger_provider_picker.use_event', 'Use event')}
                    </button>
                </div>
            </div>
        </Modal>
    );
}
