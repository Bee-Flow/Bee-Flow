/** Operator-only admission of a preinstalled package. There is no package manager on the request path. */
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { sha256Of } from '../../stores/studioAppCode/treeContent.mts';
import { buildToolchain, buildVendorProbe } from './buildWorker.mts';
import { inPool, runCompiler } from './compilerProcess.mts';
import { nodeOptions } from './projectCompiler.mts';
import { buildMemoryMb, buildMs } from './typecheck.mts';
import { CORE_MODULES, VENDORS, installedRelease, type VendorRelease } from './vendorCatalog.mts';
import { mutateVendor, vendorStatus, vendorStatuses, vendorsOffByEnv, type VendorCheck } from './vendorPackage.mts';

export class VendorConflict extends Error {
    code: string;
    constructor(code: string, message: string) {
        super(message);
        this.code = code;
    }
}

function stale(): never {
    throw new VendorConflict('vendor_changed', 'The package, compiler or approval changed. Reload the library list and test this revision again.');
}

function candidate(name: string, revision?: string) {
    if (vendorsOffByEnv().has(name)) throw new VendorConflict('vendor_off_by_env', 'This package is disabled by STUDIO_APP_CODE_VENDORS_OFF.');
    const entry = VENDORS.find(item => item.name === name);
    if (!entry) return stale();
    const release = installedRelease(entry);
    if (!release || release.revision !== revision) return stale();
    return { release, epoch: vendorStatus(entry).epoch };
}

const WORKER = path.join(import.meta.dirname, 'compiler/vendorRuntime.mts');

/** Never advertise an approval action based on a test from another compiler image. */
export function reviewStatuses() {
    return vendorStatuses().map(status => {
        const { check, name } = status;
        if (check && check.toolchain !== buildToolchain([...CORE_MODULES, name])) return { ...status, check: null };
        return status;
    });
}

/** Vite output from the built-in fixture only. No project input or arbitrary package name is accepted. */
async function executeFixture(release: VendorRelease, code: string) {
    return inPool(async () => {
        const dir = await mkdtemp(path.join(os.tmpdir(), 'bf-review-'));
        const server = path.resolve(import.meta.dirname, '../..');
        const shared = ['react', 'react-dom', 'scheduler'];
        if (release.mode === 'frame') shared.push(release.name, ...release.dependencies.map(d => d.name));
        const readRoots = [WORKER, path.join(server, 'package.json'), ...new Set(shared.map(name => path.join(server, 'node_modules', name)))];
        if (process.platform === 'linux') readRoots.push('/dev/null');
        try {
            await writeFile(path.join(dir, 'fixture.cjs'), `module.exports = function(module, require) {\n${code}\n};`, { flag: 'wx', mode: 0o600 });
            const run = await runCompiler(process.execPath, dir, nodeOptions(dir, readRoots, WORKER), {
                input: '', readRoots, ms: buildMs(), memoryMb: buildMemoryMb(), maxOutput: 512,
            });
            if (run.isolationFailed) return 'isolation' as const;
            return run.exitCode === 0 && run.output === 'checked' && !run.truncated && !run.stopped;
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });
}

async function probe(release: VendorRelease): Promise<VendorCheck> {
    const check: VendorCheck = {
        revision: release.revision, toolchain: buildToolchain([...CORE_MODULES, release.name]),
        id: randomUUID(), at: new Date().toISOString(), stage: 'compiler', ok: false,
    };
    try {
        const built = await buildVendorProbe(release.name);
        if (built?.isolationFailed) return { ...check, stage: 'isolation' };
        if (!built || built.toolchain !== check.toolchain) return check;
        check.bundle = sha256Of(built.code);
        check.stage = 'runtime';
        const rendered = await executeFixture(release, built.code);
        if (rendered === 'isolation') return { ...check, stage: 'isolation' };
        if (rendered) {
            check.stage = 'passed';
            check.ok = true;
        }
    } catch {
        // Only a stage and digest can reach the administrator. Never send source, stderr or host paths.
        check.ok = false;
    }
    return check;
}

export async function testVendor(name: string, revision: string) {
    const { release, epoch } = candidate(name, revision);
    const check = await probe(release);
    await mutateVendor(name, entry => {
        if ((entry.epoch ?? null) !== epoch) return stale();
        return { ...entry, check };
    });
    return check;
}

export type Approval = { name: string; off: boolean; revision?: string; checkId?: string };

export async function setVendorOff({ name, off, revision, checkId }: Approval) {
    const entry = VENDORS.find(v => v.name === name);
    if (!entry) return stale();
    const current = installedRelease(entry);
    const epoch = randomUUID();
    if (off) {
        if (revision && current?.revision !== revision) return stale();
        await mutateVendor(name, old => ({ off: true, epoch, approved: old.approved }));
        return;
    }
    const { release } = candidate(name, revision);
    const toolchain = buildToolchain([...CORE_MODULES, name]);
    await mutateVendor(name, old => {
        const check = old.check;
        if (!check?.ok || check.id !== checkId || check.revision !== release.revision || check.toolchain !== toolchain) return stale();
        if (toolchain === 'studio-compiler-unavailable' || !check.bundle) return stale();
        if (!old.off && old.approved?.revision === release.revision) return old;
        return { off: false, epoch, approved: { version: release.version, revision: release.revision }, check };
    });
}
