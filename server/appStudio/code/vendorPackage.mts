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
 * A vendor library is offered only when its declarations are installed on this server, and an
 * operator can turn any of them off with STUDIO_APP_CODE_VENDORS_OFF (a comma list of names);
 * an import of one that is off or missing fails the build with a sentence that says so.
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

/** The vendor names an operator turned off. */
export function vendorsOff(): Set<string> {
    return new Set(String(process.env.STUDIO_APP_CODE_VENDORS_OFF || '').split(',').map((s) => s.trim()).filter(Boolean));
}

/** Why a vendor library cannot be used here, or null when it can. */
export function vendorProblem(entry: VendorEntry): string | null {
    if (vendorsOff().has(entry.name)) return `${entry.name} is turned off on this server (STUDIO_APP_CODE_VENDORS_OFF).`;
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
