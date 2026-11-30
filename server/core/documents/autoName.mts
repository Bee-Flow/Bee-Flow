/**
 * The name a document made from a template gets once its customer is known:
 * "<template> – <customer>" ("Quote – Acme"), so a library with many quotes
 * tells them apart and finds them by customer (the library searches names).
 *
 * Only while nobody chose a name: the template's name is recorded as the base
 * when the document is made (settings.autoName, documentCopy.mts and the
 * built-in templates), and the document is named only while its name is still
 * that base or the name given here before. A name the person typed is kept.
 */

import type { Field, Settings, TemplateDoc } from './templateValues.mts';

export type AutoName = { base: string, value?: string };

const MAX_NAME = 200;
const MAX_CUSTOMER = 80;
const CUSTOMER_KEYS = new Set(['customer.name', 'customer', 'customer_name', 'customername', 'client', 'client_name', 'clientname', 'klant', 'klantnaam']);
const CUSTOMER_WORDS = ['customer', 'client', 'klant'];

const autoNameOf = (settings: Settings | null | undefined): AutoName | null => {
    const raw = settings?.autoName as { base?: unknown, value?: unknown } | undefined;
    if (!raw || typeof raw.base !== 'string' || !raw.base.trim()) return null;
    return { base: raw.base, ...(typeof raw.value === 'string' ? { value: raw.value } : {}) };
};

/** The field that names the customer: a text field called so by its key, else by its label. */
function customerField(fields: Field[]): Field | null {
    const text = fields.filter((f) => f.type === 'text');
    return text.find((f) => CUSTOMER_KEYS.has(f.key.toLowerCase()))
        || text.find((f) => CUSTOMER_WORDS.some((w) => String(f.label || '').toLowerCase().includes(w)))
        || null;
}

/** The new name and the settings that remember it; null when the name stays as it is. */
export function autoName(doc: TemplateDoc, fields: Field[], values: Settings): { name: string, autoName: AutoName } | null {
    const auto = autoNameOf(doc.settings);
    if (!auto || (doc.kind && doc.kind !== 'document') || (doc.name !== auto.base && doc.name !== auto.value)) return null;
    const field = customerField(fields);
    const raw = field ? values[field.key] : undefined;
    const customer = typeof raw === 'string' ? raw.split(/\s+/).filter(Boolean).join(' ').slice(0, MAX_CUSTOMER) : '';
    const name = (customer ? `${auto.base} – ${customer}` : auto.base).slice(0, MAX_NAME);
    return name === doc.name ? null : { name, autoName: { base: auto.base, value: name } };
}
