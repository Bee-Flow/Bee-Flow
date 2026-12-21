/**
 * The inputs shared by a saved test, the queued full round and the final transaction.
 * Only their digests and the pinned file identifiers are retained in a report.
 */
import { createRequire } from 'node:module';
import { ORG_SETTING_PREFIX } from '../featureSwitch.mts';
import { effectivePolicy, orgKey, readOrgMinimum, type EffectivePolicy } from './policy.mts';
import { fingerprintOf } from './fingerprint.mts';
import type { GateApp, GateDeps } from './gate.mts';

const nodeRequire = createRequire(import.meta.url);
type Obj = Record<string, unknown>;
export type Scope = { organizationId: string | null; sharedGroups: string[] };
export type ProjectPolicy = { enabled: boolean; toolchain: string; packages: string[]; permissions?: Record<string, string> };
export type ReleaseDeps = Pick<GateDeps, 'reports' | 'orgMinimum' | 'managed' | 'projectPolicy' | 'testDataHash' | 'baselinesHash'>;
export type Release = {
    scope: Scope; policy: EffectivePolicy; project: ProjectPolicy | null;
    testData: string | null; baselines: string | null;
};

export function scopeOf(app: GateApp, override: Partial<Scope> = {}): Scope {
    const groups = override.sharedGroups ?? app.sharedGroups ?? [];
    return { organizationId: app.organizationId || override.organizationId || null, sharedGroups: [...new Set(groups)].sort() };
}

export async function policyOf(app: GateApp, groups: string[] | null | undefined, org: string | null | undefined, appPolicy: unknown, deps: ReleaseDeps): Promise<EffectivePolicy> {
    const shared = !!(app.organizationId || org) || !!(groups ?? app.sharedGroups)?.length;
    return effectivePolicy({ shared, managed: await deps.managed(app) }, await deps.orgMinimum(app.organizationId || org || null), appPolicy);
}

function hasProject(def: unknown): boolean {
    const code = (def as { code?: Obj } | null)?.code;
    return !!(code?.build || code?.tree);
}

function vendors() {
    return nodeRequire('../code/vendorPackage.mts') as typeof import('../code/vendorPackage.mts');
}

function projectKeys(orgId: string | null): string[] {
    return [vendors().VENDOR_CONFIG_KEY, ...(orgId ? [ORG_SETTING_PREFIX + orgId] : [])];
}

export function releaseKeys(scope: Scope, def: unknown): string[] {
    const orgId = scope.organizationId;
    return [...(orgId ? [orgKey(orgId)] : []), ...(hasProject(def) ? projectKeys(orgId) : [])].sort();
}

/** Settings used by both fresh builds and recovery without a compiler. */
export function projectAccess(config: Obj, org: string | null) {
    const { appCodeSwitch, codeComponentsSwitch } = nodeRequire('../codePolicy.mts') as typeof import('../codePolicy.mts');
    const { VENDOR_CONFIG_KEY, frameModules, disabledVendors, vendorPermissions } = vendors();
    const settings = (org ? config[ORG_SETTING_PREFIX + org] : null) as Obj | null;
    const enabled = codeComponentsSwitch.installationOn() && settings?.[appCodeSwitch.name] !== false && settings?.[codeComponentsSwitch.name] !== false;
    const packages = frameModules(disabledVendors(config[VENDOR_CONFIG_KEY]));
    return { enabled, packages, permissions: vendorPermissions(config[VENDOR_CONFIG_KEY], packages) };
}

export function projectPolicyOf(config: Obj, org: string | null): ProjectPolicy {
    const { buildToolchain } = nodeRequire('../code/buildWorker.mts') as typeof import('../code/buildWorker.mts');
    const access = projectAccess(config, org);
    return { ...access, toolchain: buildToolchain(access.packages) };
}

/** Re-evaluate the exact effective policy under the same lock as the live pointer. */
export function policyNow(current: { config: Obj; appPolicy: unknown }, orgId: string | null, shared: boolean) {
    const org = (orgId ? current.config[orgKey(orgId)] : null) as { minimum?: unknown } | null;
    // Managed Solution stages are refused by this writer before the guard runs.
    return effectivePolicy({ shared, managed: false }, org?.minimum, current.appPolicy);
}

export async function currentProjectPolicy(def: unknown, org: string | null): Promise<ProjectPolicy | null> {
    if (!hasProject(def)) return null;
    const config = nodeRequire('../../stores/configStore') as { getConfigsByKeys: (keys: string[]) => Promise<Obj> };
    return projectPolicyOf(await config.getConfigsByKeys(projectKeys(org)), org);
}

export async function readRelease(app: GateApp, def: unknown, scope: Scope, deps: ReleaseDeps) {
    const [state, project, testData, baselines] = await Promise.all([
        deps.reports().appState(app.id), deps.projectPolicy?.(def, scope.organizationId), deps.testDataHash?.(app.id), deps.baselinesHash?.(app.id),
    ]);
    const policy = await policyOf(app, scope.sharedGroups, scope.organizationId, state?.policy, deps);
    const release: Release = { scope, policy, project: project ?? null, testData: testData ?? null, baselines: baselines ?? null };
    return { release, exempt: !!state?.preexisting && !state?.baselineAt };
}

export function releaseOf(def: unknown, model: unknown, release?: Release) {
    if (!release) return fingerprintOf({ def, model });
    const { policy, scope, project, testData, baselines } = release;
    return fingerprintOf({ def, model, policy: { ...policy, scope, project }, toolchain: project?.toolchain, testData, baselines });
}

/** Queries shared by regular tests and the publication check. No dependency on either runner. */
export function defaultReleaseDeps(): ReleaseDeps {
    return {
        reports: () => (nodeRequire('../../stores/studioApp/goLiveReports.mts') as typeof import('../../stores/studioApp/goLiveReports.mts')).goLiveReportStore(),
        projectPolicy: currentProjectPolicy,
        orgMinimum: (orgId) => readOrgMinimum(orgId),
        managed: async (app) => {
            const store = nodeRequire('../../stores/studioAppStore') as { managedInfoOfApp?: (a: GateApp) => Promise<unknown> };
            return typeof store.managedInfoOfApp === 'function' ? !!(await store.managedInfoOfApp(app)) : false;
        },
        testDataHash: (appId) => (nodeRequire('./twinDeps.mts') as typeof import('./twinDeps.mts')).testDataHashOfApp(appId),
        baselinesHash: (appId) => (nodeRequire('../appTests/baselines.mts') as typeof import('../appTests/baselines.mts')).baselinesHashOfApp(appId),
    };
}
