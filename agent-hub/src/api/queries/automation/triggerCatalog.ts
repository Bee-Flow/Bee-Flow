/** Only server-declared, deliverable app/event pairs are valid choices. */
export interface TriggerEvent {
    id: string;
    label: string;
    colleagues?: boolean;
    deliverability?: string;
    deliverabilityNote?: string;
}

export interface EventProvider {
    id: string;
    label: string;
    events: TriggerEvent[];
}

const record = (value: unknown): Record<string, unknown> => (
    value && typeof value === 'object' ? value as Record<string, unknown> : {}
);
const name = (v: unknown) => typeof v === 'string' ? v.trim() : '';

function parseEvent(entry: unknown): TriggerEvent[] {
    const event = record(entry);
    const id = name(event.id);
    if (!id || event.hidden === true || event.available === false) return [];
    return [{
        id,
        label: name(event.label) || id,
        colleagues: event.colleagues === true,
        deliverability: name(event.deliverability),
        deliverabilityNote: name(event.deliverabilityNote),
    }];
}

function parseProvider(entry: unknown): EventProvider[] {
    const row = record(entry);
    const id = name(row.id);
    if (!id || row.hidden === true || row.available === false || !Array.isArray(row.events)) return [];
    const events = row.events.flatMap(parseEvent);
    if (!events.length) return [];
    return [{ id, label: name(row.label) || id, events }];
}

/** A missing list is distinct from a successfully loaded empty list. */
export function eventProviders(catalog: unknown): EventProvider[] | null {
    const { triggers } = record(catalog);
    if (!Array.isArray(triggers)) return null;
    const appEvent = triggers.map(record).find(t => t.kind === 'app_event');
    if (!appEvent) return [];
    if (!Array.isArray(appEvent.providers)) return null;
    return appEvent.providers.flatMap(parseProvider);
}

export function selectableSources(providers: EventProvider[]): EventProvider[] {
    return providers.flatMap(provider => {
        const events = provider.events.filter(event => event.deliverability !== 'connector');
        return events.length ? [{ ...provider, events }] : [];
    });
}

/** Canvas templates can render before a catalog exists. They contain no app choices. */
export function offersAppStart(catalog: unknown): boolean {
    if (!('triggers' in record(catalog))) return true;
    return selectableSources(eventProviders(catalog) ?? []).length > 0;
}
