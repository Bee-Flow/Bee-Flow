import type { ShieldDoc } from './types';

export interface Choice {
    id: string;
    name: string;
}

/** Never carry library rules, samples or the rest of the policy into a choice. */
export function namedChoices(raw: unknown): Choice[] {
    if (!Array.isArray(raw)) return [];
    const choices = new Map<string, Choice>();
    for (const item of raw) {
        if (typeof item?.id !== 'string' || !item.id || item.status === 'invalid') continue;
        if (typeof item.name !== 'string' || !item.name.trim()) continue;
        choices.set(item.id, { id: item.id, name: item.name });
    }
    return [...choices.values()];
}

export function collectionsFor(doc: ShieldDoc, selected: readonly string[]) {
    const choices = new Map(namedChoices(doc.raw.patternCollections).map((entry) => [entry.id, entry.name]));
    const stale = new Set(doc.stalenessWarnings.map((warning) => warning.collectionId));
    const ids = new Set([...choices.keys(), ...selected]);
    return [...ids].map((id) => ({
        id, name: choices.get(id), invalid: !choices.has(id) || stale.has(id),
    }));
}

/** Immediate format feedback. The server also verifies the public suffix list. */
export function validHostname(value: string) {
    const [hostname, port, ...other] = value.split(':');
    if (!hostname || !hostname.includes('.') || other.length || hostname.length > 253) return false;
    if (port !== undefined && (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535)) return false;
    if (/^[.\d]+$/.test(hostname)) return false;
    return hostname.split('.').every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part));
}
