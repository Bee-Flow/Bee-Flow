/** The installation supplies these entries. An app cannot add a package, change its entry or supply a probe. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';

export interface VendorEntry {
    name: string;
    major: number;
    typesPackage: string;
    typesFile: string;
    inFrame: boolean;
    bundleEntry?: string;
    typeDependencies?: readonly string[];
    /** A reviewed fixture, compiled by exactly the same pipeline as a Studio project. */
    probe?: string;
    /** Preserve access for pre-existing installations on these exact, already released revisions. */
    shipped?: { version: string; revision: string };
}

export const CORE_MODULES: readonly string[] = Object.freeze(['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', '@beeflow/app', '@beeflow/ui']);
export const VENDORS: readonly VendorEntry[] = Object.freeze([
    {
        name: 'zod', major: 4, typesPackage: 'zod', typesFile: 'index.d.ts', inFrame: false, bundleEntry: 'index.js',
        shipped: { version: '4.6.7', revision: 'sha256:fbfefdaed84d45cd5f6f1bd784a2dc072d351e9d8a410d9654d8950d0e2bb665' },
        probe: `import { z } from "zod"; export default function Check() { return <span>{z.string().parse("checked")}</span>; }`,
    },
    {
        name: 'date-fns', major: 4, typesPackage: 'date-fns', typesFile: 'index.d.ts', inFrame: false, bundleEntry: 'index.js',
        probe: `import { addDays } from "date-fns"; export default function Check() {
            const day: Date = addDays(new Date(2026, 1, 1), 2);
            return <span>{day.getDate() === 3 ? "checked" : "incorrect"}</span>;
        }`,
    },
    {
        name: 'decimal.js', major: 10, typesPackage: 'decimal.js', typesFile: 'decimal.d.ts', inFrame: false, bundleEntry: 'decimal.mjs',
        probe: `import Decimal from "decimal.js"; export default function Check() {
            const amount = new Decimal("0.1").plus("0.2");
            return <span>{amount.eq("0.3") ? "checked" : "incorrect"}</span>;
        }`,
    },
    {
        name: '@tanstack/react-virtual', major: 3, typesPackage: '@tanstack/react-virtual', typesFile: 'dist/esm/index.d.ts',
        inFrame: true, typeDependencies: ['@tanstack/virtual-core'],
        shipped: { version: '3.14.31', revision: 'sha256:b6e29a164db8c52686842d1ef940539d8c684a6098afca508b5069319d2d1c35' },
        probe: `import { useVirtualizer } from "@tanstack/react-virtual"; export default function Check() {
            const list = useVirtualizer({ count: 2, getScrollElement: () => null, estimateSize: () => 20 });
            return <span>{list.getTotalSize() === 40 ? "checked" : "incorrect"}</span>;
        }`,
    },
    { name: 'recharts', major: 3, typesPackage: 'recharts', typesFile: 'types/index.d.ts', inFrame: false },
]);

const SERVER = path.resolve(import.meta.dirname, '../..');
const ROOT = path.join(SERVER, 'node_modules');
const PEERS = ['react', 'react-dom', 'scheduler', '@types/react', '@types/react-dom', 'csstype'];

type Package = {
    version: string; integrity?: string; license?: string; hasInstallScript?: boolean;
    dependencies?: Record<string, string>; peerDependencies?: Record<string, string>;
};
type Locked = { name: string; version: string; integrity: string };
export type VendorRelease = Locked & {
    revision: string; license: string | null; mode: 'bundle' | 'frame'; dependencies: Locked[];
};

let packages: Record<string, Package> | undefined;
export function lockedPackage(name: string) {
    if (!packages) {
        const file = readFileSync(path.join(SERVER, 'package-lock.json'), 'utf8');
        packages = (JSON.parse(file) as { packages: Record<string, Package> }).packages;
    }
    return packages['node_modules/' + name];
}

/** No nested package substitutions or unreviewed transitive dependencies. */
function lockedInput(name: string, closure: string[]): Locked {
    const dir = path.join(ROOT, name);
    const lock = lockedPackage(name);
    if (!lock?.integrity || realpathSync(dir) !== dir) throw Error('Package is missing or redirected');
    const installed = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as Package;
    if (installed.version !== lock.version || lock.hasInstallScript) throw Error('Package does not match the reviewed release');
    for (const dep of [...Object.keys(installed.dependencies ?? {}), ...Object.keys(installed.peerDependencies ?? {})]) {
        if (!closure.includes(dep) || existsSync(path.join(dir, 'node_modules', dep))) throw Error('Package dependency is not reviewed');
    }
    return { name, version: lock.version, integrity: lock.integrity };
}

const releases = new Map<VendorEntry, VendorRelease | null>();

function inspect(v: VendorEntry): VendorRelease | null {
    if (!v.probe || !(v.bundleEntry || v.inFrame)) return null;
    const dependencies = [...(v.typeDependencies ?? []), ...(v.inFrame ? PEERS : [])].sort();
    const closure = [v.name, ...dependencies];
    const pkg = lockedInput(v.name, closure);
    if (Number.parseInt(pkg.version, 10) !== v.major || !existsSync(path.join(ROOT, v.typesPackage, v.typesFile))) return null;
    if (v.bundleEntry && !existsSync(path.join(ROOT, v.name, v.bundleEntry))) return null;
    const mode = v.inFrame ? 'frame' as const : 'bundle' as const;
    const details = { ...pkg, license: lockedPackage(v.name)?.license ?? null, mode, dependencies: dependencies.map(name => lockedInput(name, closure)) };
    const inputs = [details, v.typesPackage, v.typesFile, v.bundleEntry, v.probe];
    const revision = 'sha256:' + createHash('sha256').update(JSON.stringify(inputs)).digest('hex');
    return { ...details, revision };
}

/** Installation contents are immutable for the lifetime of a server process. */
export function installedRelease(entry: VendorEntry): VendorRelease | null {
    if (!releases.has(entry)) {
        try { releases.set(entry, inspect(entry)); }
        catch { releases.set(entry, null); }
    }
    return releases.get(entry) ?? null;
}

export function vendorRevisions(modules: readonly string[]) {
    const out: Record<string, string> = {};
    for (const v of VENDORS) {
        if (!modules.includes(v.name)) continue;
        const release = installedRelease(v);
        if (!release) throw Error('An approved library does not match this installation');
        out[v.name] = release.revision;
    }
    return out;
}
