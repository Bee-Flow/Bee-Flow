import { deepEqual } from '@/utils/deepEqual';

export type FailureMode = 'fail_open' | 'fail_closed';

export interface SafeguardFields {
    collectionIds: string[];
    action: 'delete' | 'redact';
    scope: { userInput: boolean; agentOutput: boolean };
    piiFailureMode: FailureMode;
    dlpFailureMode: FailureMode;
    attachmentLargeInputPolicy: FailureMode;
    dlpAllowlistedHosts: string[];
    webSearchGuardPiiCategories: string[];
}

type Document = Record<string, unknown>;

const strings = (value: unknown) => Array.isArray(value)
    ? value.filter((id): id is string => typeof id === 'string' && id.length > 0) : [];

export function readSafeguards(row: Document): SafeguardFields {
    const scope = row.scope as Partial<SafeguardFields['scope']> | undefined;
    const dlpFailureMode = row.dlpFailureMode === 'fail_open' ? 'fail_open' : 'fail_closed';
    return {
        collectionIds: strings(row.collectionIds),
        action: row.action === 'redact' ? 'redact' : 'delete',
        scope: { userInput: scope?.userInput !== false, agentOutput: scope?.agentOutput !== false },
        piiFailureMode: readFailureMode(row.piiFailureMode, dlpFailureMode),
        dlpFailureMode,
        attachmentLargeInputPolicy: readFailureMode(row.attachmentLargeInputPolicy, 'fail_open'),
        dlpAllowlistedHosts: strings(row.dlpAllowlistedHosts),
        webSearchGuardPiiCategories: strings(row.webSearchGuardPiiCategories),
    };
}

function readFailureMode(value: unknown, fallback: FailureMode): FailureMode {
    return value === 'fail_open' || value === 'fail_closed' ? value : fallback;
}

/** Preserve absent defaults and stored fields unless the administrator changes that control. */
export function changedSafeguards(row: Document, fields: SafeguardFields) {
    const current = readSafeguards(row);
    return Object.fromEntries(Object.entries(fields).filter(([key, value]) => !deepEqual(current[key as keyof SafeguardFields], value)));
}

function collectionNames(entries: unknown) {
    const names = new Map<string, string>();
    if (!Array.isArray(entries)) return names;
    for (const { id, name } of entries.filter(isNamedCollection)) names.set(id, name);
    return names;
}

function isNamedCollection(value: unknown): value is { id: string; name: string } {
    if (typeof value !== 'object' || value === null) return false;
    const { id, name } = value as { id?: unknown; name?: unknown };
    return typeof id === 'string' && !!id && typeof name === 'string' && !!name.trim();
}

export function collectionsFor(row: Document | null, selected: readonly string[]) {
    const available = Array.isArray(row?.patternCollections);
    const names = collectionNames(row?.patternCollections);
    const warnings: Array<{ collectionId?: string }> = Array.isArray(row?.stalenessWarnings) ? row.stalenessWarnings : [];
    const stale = new Set(warnings.map(warning => warning?.collectionId));
    const ids = new Set([...names.keys(), ...selected]);
    return {
        available,
        choices: [...ids].map(id => ({
            id, name: names.get(id), invalid: stale.has(id) || (available && !names.has(id)),
        })),
    };
}

export const MAX_TRUSTED_HOSTS = 50;

/** Quick format feedback. The server verifies the public suffix list. */
export function validModelHostname(value: string) {
    const [hostname, port, ...other] = value.split(':');
    if (!hostname || !hostname.includes('.') || other.length || hostname.length > 253) return false;
    if (port !== undefined && (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535)) return false;
    if (/^[.\d]+$/.test(hostname)) return false;
    return hostname.split('.').every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part));
}
