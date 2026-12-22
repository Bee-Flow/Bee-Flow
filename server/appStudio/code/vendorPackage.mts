/** A single installation-level policy for import resolution, typed declarations and publication. */
import { createRequire } from 'node:module';
import path from 'node:path';
import { CORE_MODULES, VENDORS, installedRelease, type VendorEntry } from './vendorCatalog.mts';

export { CORE_MODULES, VENDORS, type VendorEntry };
const nodeRequire = createRequire(import.meta.url);
const packageDir = (name: string) => path.resolve(import.meta.dirname, '../../node_modules', name);

export type VendorCheck = {
    id: string; revision: string; toolchain: string; at: string; ok: boolean;
    stage: 'isolation' | 'compiler' | 'runtime' | 'passed'; bundle?: string;
};

export type VendorDecision = {
    off: boolean; epoch?: string; approved?: { version: string; revision: string }; check?: VendorCheck;
};
export type VendorSettings = { version: 1; entries: Record<string, VendorDecision> };

export function vendorsOffByEnv(): Set<string> {
    return new Set(String(process.env.STUDIO_APP_CODE_VENDORS_OFF || '').split(',').map(s => s.trim()).filter(Boolean));
}

export const VENDOR_CONFIG_KEY = 'studio_code_vendors_off';
const REFRESH_MS = 5000;
let refreshedAt = 0;
let configured = false;
let settings: VendorSettings = { version: 1, entries: {} };

type ConfigStore = {
    getConfigFresh(key: string): Promise<unknown>;
    mutateConfig(key: string, change: (current: unknown) => VendorSettings): Promise<unknown>;
};
const configStore = (): ConfigStore => nodeRequire('../../stores/configStore') as ConfigStore;

/** Older installations stored a list of revoked package names. Keep those decisions. */
export function vendorSettings(value: unknown): VendorSettings {
    const raw = typeof value === 'string' ? JSON.parse(value) as unknown : value;
    if (raw === null || raw === undefined) return { version: 1, entries: {} };
    if (Array.isArray(raw)) {
        const entries: VendorSettings['entries'] = {};
        for (const v of VENDORS) if (raw.includes(v.name)) entries[v.name] = { off: true };
        return { version: 1, entries };
    }
    const saved = raw as VendorSettings;
    if (saved.version !== 1 || !saved.entries || typeof saved.entries !== 'object') throw Error('Unsupported managed package settings');
    return saved;
}

function allowed(v: VendorEntry, entry?: VendorDecision) {
    const release = installedRelease(v);
    return !!release && !entry?.off && (entry?.approved ?? v.shipped)?.revision === release.revision;
}

export function disabledVendors(raw: unknown) {
    const { entries } = vendorSettings(raw);
    return new Set(VENDORS.filter(v => !allowed(v, entries[v.name])).map(v => v.name));
}

/** The permission generation belongs to test evidence. A review alone changes no permission. */
export function vendorPermissions(raw: unknown, packages: string[]) {
    const { entries } = vendorSettings(raw);
    return Object.fromEntries(VENDORS.filter(v => packages.includes(v.name)).map(v => [v.name, entries[v.name]?.epoch ?? 'shipped']));
}

export function vendorsOff(): Set<string> {
    return new Set([...vendorsOffByEnv(), ...disabledVendors(settings)]);
}

/** Authoring hints can use the cache. Administration and publication use fresh reads. */
export async function refreshVendorSettings(force = false, required = false): Promise<void> {
    if (!force && Date.now() - refreshedAt < REFRESH_MS) return;
    refreshedAt = Date.now();
    try {
        const value = await configStore().getConfigFresh(VENDOR_CONFIG_KEY);
        configured = true;
        settings = vendorSettings(value);
    } catch (error) {
        // A disconnected development compiler can use the two shipped revisions only.
        // Never keep a cached grant when a configured server loses access to policy.
        if (configured || required || process.env.NODE_ENV === 'production') {
            settings = vendorSettings(VENDORS.map(v => v.name));
        }
        if (required) throw error;
    }
}

/** Every mutation is based on the row read under the configuration store's advisory lock. */
export async function mutateVendor(name: string, change: (entry: VendorDecision) => VendorDecision) {
    const next = await configStore().mutateConfig(VENDOR_CONFIG_KEY, current => {
        const state = vendorSettings(current);
        const entry = change(state.entries[name] ?? { off: false });
        return { ...state, entries: { ...state.entries, [name]: entry } };
    });
    settings = vendorSettings(next);
    configured = true;
    refreshedAt = Date.now();
}

export function _resetVendorSettings(): void {
    configured = false;
    settings = { version: 1, entries: {} };
    refreshedAt = 0;
}

export function vendorStatus(v: VendorEntry) {
    const entry = settings.entries[v.name];
    const release = installedRelease(v);
    const off = vendorsOffByEnv().has(v.name) ? 'env' : entry?.off ? 'instance' : null;
    const check = entry?.check;
    return {
        name: v.name, major: v.major, release, off, epoch: entry?.epoch ?? null,
        offered: !off && allowed(v, entry), problem: vendorProblem(v),
        previous: entry?.approved ?? v.shipped ?? null,
        check: check && check.revision === release?.revision ? check : null,
    };
}
export const vendorStatuses = () => VENDORS.map(vendorStatus);

export function vendorProblem(entry: VendorEntry, disabled = disabledVendors(settings)): string | null {
    if (vendorsOffByEnv().has(entry.name)) return `${entry.name} is turned off on this server (STUDIO_APP_CODE_VENDORS_OFF).`;
    if (!installedRelease(entry)) return `${entry.name} has no verified installation on this server.`;
    if (!disabled.has(entry.name)) return null;
    if (settings.entries[entry.name]?.off) return `${entry.name} is turned off on this server by its administrator.`;
    return `${entry.name} needs administrator approval for this exact release before it can be imported.`;
}

/** Every import name approved on this server. */
export function frameModules(disabled = disabledVendors(settings)): string[] {
    return [...CORE_MODULES, ...VENDORS.filter(v => vendorProblem(v, disabled) === null).map(v => v.name)];
}

/** The vendor libraries that are offered: name -> declaration file. */
export function vendorTypes(packages: readonly string[] = frameModules()): Record<string, string> {
    const out: Record<string, string> = {};
    for (const v of VENDORS) {
        if (!packages.includes(v.name)) continue;
        const dir = packageDir(v.typesPackage);
        if (dir) out[v.name] = path.join(dir, v.typesFile);
    }
    return out;
}

/** The directories of the offered vendors' declarations. */
export function vendorReadRoots(packages: readonly string[] = frameModules()): string[] {
    return VENDORS.filter((v) => packages.includes(v.name))
        .flatMap((v) => [v.typesPackage, ...(v.typeDependencies ?? [])]).map(packageDir).filter((d): d is string => typeof d === 'string');
}

export function bundledVendors(packages: readonly string[]): Record<string, string> {
    const entries: Record<string, string> = {};
    for (const v of VENDORS) if (v.bundleEntry && packages.includes(v.name)) entries[v.name] = v.bundleEntry;
    return entries;
}

/** A sentence for an import of a vendor that is not offered, or null when `spec` is no vendor. */
export function unavailableVendorSentence(spec: string): string | null {
    const entry = VENDORS.find((v) => v.name === spec);
    return entry ? vendorProblem(entry) : null;
}
