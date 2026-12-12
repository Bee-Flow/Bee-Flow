/**
 * The fixed package app code may import besides its own files: the modules the frame runtime of
 * App Studio provides (agent-hub src/appCode/runtime), each pinned to one major version, and the
 * declaration files the type check reads for them. Nothing else exists for app code: there is no
 * free choice of npm packages and no package host.
 *
 *   frameModules()        every module name app code may import on this server
 *   vendorTypes()         module name -> declaration file, for the type check's `paths`
 *   vendorReadRoots()     the directories those declarations live in (the check may read them)
 *
 * A vendor library is offered only when its declarations are installed on this server, and the
 * administrator of the installation can turn any of them off: with the switch of each library in
 * the administration (the instance setting, vendorSettings below) or with STUDIO_APP_CODE_VENDORS_OFF
 * (a comma list of names; this one cannot be turned back on in the screen). An import of one that is
 * off or missing fails the build with a sentence that says so. There is no library beyond these
 * and no free choice of npm packages.
 */

import { createRequire } from 'node:module';
import path from 'node:path';

const nodeRequire = createRequire(import.meta.url);

export interface VendorEntry {
    /** The import name. */
    name: string;
    /** The major version the frame runtime pins. */
    major: number;
    /** The package whose declarations type it, and the file inside it. */
    typesPackage: string;
    typesFile: string;
    /** Whether the frame runtime (agent-hub src/appCode/runtime/entry.ts) bundles it in this version. */
    inFrame: boolean;
}

/** The modules every build has: React 19 and the two modules of Bee Flow (declared by envTypes.mts). */
export const CORE_MODULES: readonly string[] = Object.freeze(['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', '@beeflow/app', '@beeflow/ui']);

/** The vendor libraries, each pinned and each one an operator can turn off. */
export const VENDORS: readonly VendorEntry[] = Object.freeze([
    { name: 'zod', major: 4, typesPackage: 'zod', typesFile: 'index.d.cts', inFrame: false },
    { name: 'date-fns', major: 4, typesPackage: 'date-fns', typesFile: 'index.d.ts', inFrame: false },
    { name: '@tanstack/react-virtual', major: 3, typesPackage: '@tanstack/react-virtual', typesFile: 'dist/esm/index.d.ts', inFrame: true },
    { name: 'recharts', major: 3, typesPackage: 'recharts', typesFile: 'types/index.d.ts', inFrame: false },
]);

function packageDir(name: string): string | null {
    try {
        return path.dirname(nodeRequire.resolve(`${name}/package.json`));
    } catch {
        return null;
    }
}

function majorOf(dir: string): number {
    try {
        const version = String((nodeRequire(path.join(dir, 'package.json')) as { version?: unknown }).version || '');
        return Number.parseInt(version, 10);
    } catch {
        return Number.NaN;
    }
}

/** The vendor names the env value turned off. */
export function vendorsOffByEnv(): Set<string> {
    return new Set(String(process.env.STUDIO_APP_CODE_VENDORS_OFF || '').split(',').map((s) => s.trim()).filter(Boolean));
}

// The names the administrator turned off in the screen: the instance setting, read from the config store
// (refreshVendorSettings) and kept here so the sync questions of the build can ask it.
let offByInstance: Set<string> = new Set();
const CONFIG_KEY = 'studio_code_vendors_off';
const REFRESH_MS = 5000;
let refreshedAt = 0;

type ConfigStore = { getConfig: (k: string) => Promise<unknown>; setConfig: (k: string, v: unknown) => Promise<void> };
const configStore = (): ConfigStore => nodeRequire('../../stores/configStore') as ConfigStore;

/** The vendor names an operator turned off: by env or by the instance setting. */
export function vendorsOff(): Set<string> {
    return new Set([...vendorsOffByEnv(), ...offByInstance]);
}

/** Read the instance setting (at most every few seconds, so a change on another replica arrives soon). A store that cannot be read leaves what was known. */
export async function refreshVendorSettings(force = false): Promise<void> {
    if (!force && Date.now() - refreshedAt < REFRESH_MS) return;
    refreshedAt = Date.now();
    try {
        const raw = await configStore().getConfig(CONFIG_KEY);
        const list = typeof raw === 'string' ? JSON.parse(raw) : raw;
        offByInstance = new Set(Array.isArray(list) ? list.filter((n): n is string => typeof n === 'string' && VENDORS.some((v) => v.name === n)) : []);
    } catch {
        // keep the last known setting: an unreadable store must not change what is offered
    }
}

/** Turn one vendor library off or on for the whole installation. Returns the names that are off now. */
export async function setVendorOff(name: string, off: boolean): Promise<string[]> {
    if (!VENDORS.some((v) => v.name === name)) throw new Error(`${name} is not a library of the fixed package.`);
    await refreshVendorSettings(true);
    const next = new Set(offByInstance);
    if (off) next.add(name); else next.delete(name);
    await configStore().setConfig(CONFIG_KEY, JSON.stringify([...next].sort()));
    offByInstance = next;
    refreshedAt = Date.now();
    return [...next].sort();
}

/** For tests: forget the instance setting. */
export function _resetVendorSettings(): void {
    offByInstance = new Set();
    refreshedAt = 0;
}

export interface VendorStatus { name: string; major: number; offered: boolean; off: 'instance' | 'env' | null; problem: string | null }

/** Every library of the fixed package with whether it is offered and, when not, why. */
export function vendorStatuses(): VendorStatus[] {
    const env = vendorsOffByEnv();
    return VENDORS.map((v) => ({
        name: v.name, major: v.major,
        offered: vendorProblem(v) === null,
        off: env.has(v.name) ? 'env' : offByInstance.has(v.name) ? 'instance' : null,
        problem: vendorProblem(v),
    }));
}

/** Why a vendor library cannot be used here, or null when it can. */
export function vendorProblem(entry: VendorEntry): string | null {
    if (vendorsOffByEnv().has(entry.name)) return `${entry.name} is turned off on this server (STUDIO_APP_CODE_VENDORS_OFF).`;
    if (offByInstance.has(entry.name)) return `${entry.name} is turned off on this server by its administrator.`;
    if (!entry.inFrame) return `${entry.name} is not in the frame that draws code components yet.`;
    const dir = packageDir(entry.typesPackage);
    if (!dir) return `${entry.name} is not installed on this server.`;
    if (majorOf(dir) !== entry.major) return `${entry.name} ${entry.major} is not installed on this server.`;
    return null;
}

/** Every module name app code may import here. */
export function frameModules(): string[] {
    return [...CORE_MODULES, ...VENDORS.filter((v) => vendorProblem(v) === null).map((v) => v.name)];
}

/** The vendor libraries that are offered: name -> declaration file. */
export function vendorTypes(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const v of VENDORS) {
        if (vendorProblem(v) !== null) continue;
        const dir = packageDir(v.typesPackage);
        if (dir) out[v.name] = path.join(dir, v.typesFile);
    }
    return out;
}

/** The directories of the offered vendors' declarations. */
export function vendorReadRoots(): string[] {
    return VENDORS.filter((v) => vendorProblem(v) === null).map((v) => packageDir(v.typesPackage)).filter((d): d is string => typeof d === 'string');
}

/** A sentence for an import of a vendor that is not offered, or null when `spec` is no vendor. */
export function unavailableVendorSentence(spec: string): string | null {
    const entry = VENDORS.find((v) => v.name === spec);
    return entry ? vendorProblem(entry) : null;
}
