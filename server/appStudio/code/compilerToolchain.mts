/** Pinned compiler and frame packages, used for both process isolation and build identity. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { toolchainName } from './typecheck.mts';
import { bundledVendors, frameModules, VENDORS } from './vendorPackage.mts';
import { lockedPackage, vendorRevisions } from './vendorCatalog.mts';

const DIR = import.meta.dirname;
const SERVER = path.resolve(DIR, '../..');
const NODE_MODULES = path.join(SERVER, 'node_modules');
const COMPILER = ['vite', '@vitejs/plugin-react', 'rolldown', 'lightningcss', '@babel/parser'];
const FRAME = ['react', 'react-dom', '@types/react', '@types/react-dom', 'csstype', 'scheduler'];
const TOOL_SOURCES = [
    'compiler/project.mts', 'compiler/sourceGate.mts', 'compiler/styles.mts', 'compiler/vite.mts',
    'compiler/worker.mts', 'projectFiles.mts', 'visualSource.mts', 'visualHooks.mts', 'visualSites.mts', '../../shared/appCode/build.mjs',
];
const BUILD_SOURCES = [
    ...TOOL_SOURCES, 'buildWorker.mts', 'typecheck.mts', 'compilerToolchain.mts', 'compilerProcess.mts',
    'projectCompiler.mts', 'projectArtifacts.mts', 'vendorPackage.mts', 'vendorCatalog.mts', 'importSpecs.mts', 'importGate.mts',
    'vendorReview.mts', 'compiler/vendorRuntime.mts',
];
const cache = new Map<string, { toolchain: string; dependencies: Record<string, string>; revisions: Record<string, string>; readRoots: string[] }>();

function readPackage(dir: string): { version: string; dependencies?: Record<string, string> } {
    return JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
}

/** Only packages reachable from the compiler itself. No server-wide node_modules grant. */
function compilerPackages() {
    const dirs = new Set<string>();
    const versions: Record<string, string> = {};
    function add(name: string, parent: string) {
        const nested = path.join(parent, 'node_modules', name);
        const dir = existsSync(nested) ? nested : path.join(NODE_MODULES, name);
        if (dirs.has(dir)) return;
        dirs.add(dir);
        const pkg = readPackage(dir);
        const key = path.relative(NODE_MODULES, dir).split(path.sep).join('/').replaceAll('/node_modules/', '>');
        versions[key] = pkg.version;
        for (const dep of Object.keys(pkg.dependencies ?? {}).sort()) add(dep, dir);
    }
    for (const name of COMPILER) add(name, SERVER);
    // Native bindings are optional dependencies selected by npm for this host.
    for (const prefix of ['@rolldown/binding-', 'lightningcss-']) {
        for (const suffix of ['', '-gnu', '-musl', '-msvc']) {
            const name = `${prefix}${process.platform}-${process.arch}${suffix}`;
            const dir = path.join(NODE_MODULES, name);
            if (existsSync(dir)) dirs.add(dir);
        }
    }
    return { dirs: [...dirs], versions };
}

function signature(dependencies: Record<string, string>, modules: string[], revisions: Record<string, string>): string {
    const integrity = Object.keys(dependencies).map(name => {
        const locked = lockedPackage(name.replaceAll('>', '/node_modules/'));
        if (!locked?.integrity || locked.version !== dependencies[name]) throw Error('The Studio compiler differs from its lockfile.');
        return locked.integrity;
    });
    const hash = createHash('sha256').update(JSON.stringify([dependencies, modules, integrity, revisions]));
    for (const name of BUILD_SOURCES) hash.update(readFileSync(path.join(DIR, name)));
    return `${toolchainName()}+vite-${dependencies.vite}+react-${dependencies.react}+visual-1+${hash.digest('hex')}`;
}

export function projectToolchain(modules: string[] = frameModules()) {
    const key = JSON.stringify([modules, toolchainName()]);
    const cached = cache.get(key);
    if (cached) return cached;
    const { dirs, versions } = compilerPackages();
    const dependencies: Record<string, string> = { ...versions, typescript: toolchainName().slice('typescript-'.length) };
    const offered = VENDORS.filter((v) => modules.includes(v.name)).flatMap((v) => [v.typesPackage, ...(v.typeDependencies ?? [])]);
    for (const name of [...FRAME, ...offered]) dependencies[name] = readPackage(path.join(NODE_MODULES, name)).version;
    const readRoots = [
        ...TOOL_SOURCES.map((name) => path.join(DIR, name)), path.join(SERVER, 'package.json'),
        ...dirs, ...Object.keys(bundledVendors(modules)).map((name) => path.join(NODE_MODULES, name)),
    ];
    if (process.platform === 'linux') readRoots.push('/dev/null');
    const revisions = vendorRevisions(modules);
    const config = { toolchain: signature(dependencies, modules, revisions), dependencies, revisions, readRoots };
    cache.set(key, config);
    return config;
}
