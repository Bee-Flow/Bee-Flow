/**
 * The publish gate for an app's code components: only a green build that is current goes live.
 *
 * An app that declares code components (or pins a code tree) is refused when its definition pins
 * no build, when the pinned build is not in the store or is red, or when the build is stale: the
 * id the pinned tree, the schema and the data model would build to now (buildWorker.mts
 * expectedBuildId) is not the pinned one. appAudience.js asks this for every publish, an ordinary
 * one and a stage's, so no policy goes around it.
 *
 * Answers null (go) or { status, body: { error, code, msgs } }: `msgs` the sentence as a key of the
 * namespace studio_code, so the publish dialog can say it in the person's language and offer the
 * button that builds the code and publishes again (code/CodePublishRefusal.tsx); `error` the same
 * sentence in the language of the owner, who publishes (English when that is unknown or the
 * lookup fails), so a screen that shows only `error` does not show English to a Dutch owner.
 */

import { createRequire } from 'node:module';
import type { BuildRow, CodeStore } from '../../stores/studioAppCode/codeStore.mts';
import { verifiedManifest } from '../../stores/studioAppCode/treeContent.mts';
import { buildMatches, retainedBuildId } from './buildWorker.mts';
import { intactProject } from './projectArtifacts.mts';
import { refreshVendorSettings, VENDORS } from './vendorPackage.mts';
import { installedRelease } from './vendorCatalog.mts';
import { hashDefinition } from '../../core/packaging/definitionHash.mts';
import { isObject, schemaHash } from './codeComponents.mts';
import { libraryPinsOf, resolveLibraries } from './orgLibraries.mts';
import { draftOrgId } from '../codePolicy.mts';
import { designRefusal } from './visualProject.mts';
import { defaultCodeStore } from './codeTree.mts';

const nodeRequire = createRequire(import.meta.url);

export interface GateInput {
    appId: string;
    ownerId: string;
    orgId?: string | null;
    libraryStore?: import('../../stores/studioAppCode/orgLibraries.mts').OrgLibraryStore;
    def: unknown;
    dataModel?: unknown;
    store?: CodeStore;
    /** The language the owner reads in (default: i18n/personLocale.mts, from their account). */
    localeOf?: (ownerId: string) => Promise<string>;
    /** One key in a language (default: i18n/translate.js). */
    translate?: (locale: string, key: string) => Promise<string>;
}
export interface GateRefusal { status: number; body: { error: string; code: string; msgs: Array<{ key: string }> } }

/** True when the definition has code components to build. */
export function usesCode(def: unknown): boolean {
    if (!isObject(def)) return false;
    const decls = isObject(def.codeComponents) ? Object.keys(def.codeComponents) : [];
    return decls.length > 0 || (isObject(def.code) && typeof def.code.tree === 'string');
}

/** The refusal's sentence as a key: code.not_built -> studio_code.publish_not_built, and so on. */
const refusal = (code: string, error: string): GateRefusal => ({ status: 409, body: { error, code, msgs: [{ key: `studio_code.publish_${code.slice('code.'.length)}` }] } });

const defaultLocaleOf = (ownerId: string): Promise<string> => (nodeRequire('../../i18n/personLocale.mts') as { personLocale: (req: null, userId: string) => Promise<string> }).personLocale(null, ownerId);
const defaultTranslate = (locale: string, key: string): Promise<string> => (nodeRequire('../../i18n/translate.js') as { translate: (l: string, k: string) => Promise<string> }).translate(locale, key);

/** The refusal with `error` in the owner's language; the English sentence when that is English, unknown or fails. */
async function inOwnersLanguage(out: GateRefusal, input: GateInput): Promise<GateRefusal> {
    const key = out.body.msgs[0]?.key;
    try {
        const locale = await (input.localeOf ?? defaultLocaleOf)(input.ownerId);
        if (!key || !locale || locale.toLowerCase().startsWith('en')) return out;
        const text = await (input.translate ?? defaultTranslate)(locale, key);
        return typeof text === 'string' && text && text !== key ? { ...out, body: { ...out.body, error: text } } : out;
    } catch {
        return out;
    }
}

async function dataModelOf(input: GateInput): Promise<unknown> {
    if (input.dataModel !== undefined) return input.dataModel;
    const data = nodeRequire('../../stores/studioAppDataStore') as { getDataModel: (appId: string, ownerId: string) => Promise<{ model?: unknown } | null> };
    return (await data.getDataModel(input.appId, input.ownerId))?.model ?? null;
}

export async function codeBuildRefusal(input: GateInput): Promise<GateRefusal | null> {
    const out = await refusalOf(input);
    return out ? inOwnersLanguage(out, input) : null;
}

async function librariesAvailable(input: GateInput) {
    const pins = libraryPinsOf(input.def);
    if (!Object.keys(pins).length) return true;
    const orgId = input.orgId === undefined ? await draftOrgId({ userId: input.ownerId }) : input.orgId;
    const { problems } = await resolveLibraries({ orgId, pins, store: input.libraryStore });
    return !problems.length;
}

/** Recheck with the stores and package selection of the publication transaction. No pool reads here. */
type LockedCode = Required<Pick<GateInput, 'appId' | 'ownerId' | 'orgId' | 'store' | 'libraryStore' | 'dataModel' | 'def'>>;
export async function lockedCodeMatches(input: LockedCode, packages: string[]): Promise<boolean> {
    if (await refusalOf(input, packages)) return false;
    const tree = (input.def as { code?: { tree?: string } }).code?.tree;
    return !!tree && !!await input.store.treeTexts(input.appId, tree);
}

function retainedApprovals(manifest: Record<string, unknown>, imports: Set<string>) {
    const { revisions, dependencies } = manifest;
    for (const entry of VENDORS) {
        if (!imports.has(entry.name)) continue;
        const release = installedRelease(entry);
        if (!release || !isObject(dependencies) || dependencies[entry.name] !== release.version) return false;
        // The earliest project manifests recorded only package versions.
        if (revisions !== undefined && (!isObject(revisions) || revisions[entry.name] !== release.revision)) return false;
    }
    return true;
}

async function retainedArtifact(input: LockedCode, row: BuildRow, publishedModel: unknown, imports: Set<string>) {
    const { appId, def, store, dataModel } = input;
    const identity = retainedBuildId(def, dataModel, row.toolchain);
    if (row.artifacts.manifest) {
        const manifest = await verifiedManifest(store, appId, row);
        return !!manifest && identity === row.buildId && retainedApprovals(manifest, imports);
    }
    // Earlier component releases predate manifests. Compare their original
    // and current typed inputs under one schema, then verify the actual bytes.
    if (publishedModel && identity !== retainedBuildId(def, publishedModel, row.toolchain)) return false;
    return intactProject(store, appId, row, true);
}

/** Recovery consumes the original artifact, even if the build worker is offline or has since changed. */
export async function retainedCodeMatches(input: LockedCode, packages: string[], publishedModel: unknown): Promise<boolean> {
    const { appId, def, store } = input;
    if (!isObject(def) || !isObject(def.code)) return false;
    const pin = def.code;
    if (typeof pin.build !== 'string' || typeof pin.bundle !== 'string') return false;
    const row = await store.getBuild(appId, pin.build);
    if (!row || row.treeHash !== pin.tree || row.artifacts.bundle !== pin.bundle) return false;
    if (!await store.treeTexts(appId, row.treeHash)) return false;
    if (!await librariesAvailable(input) || hashDefinition(libraryPinsOf(def)) !== hashDefinition(row.libraries)) return false;
    const imports = new Set(Object.values(row.imports).flat());
    if (VENDORS.some(v => imports.has(v.name) && !packages.includes(v.name))) return false;
    return await retainedArtifact(input, row, publishedModel, imports) && !await designRefusal(def, appId, store, pin.bundle, publishedModel);
}

async function refusalOf(input: GateInput, packages?: string[]): Promise<GateRefusal | null> {
    if (!usesCode(input.def)) return null;
    if (!packages) await refreshVendorSettings(true);
    const def = input.def as Record<string, unknown>;
    const pin = isObject(def.code) ? def.code : {};
    if (typeof pin.build !== 'string') return refusal('code.not_built', 'The code of this app has not been built yet. Build it, then publish.');
    const store = input.store || defaultCodeStore();
    const build = await store.getBuild(input.appId, pin.build);
    if (!build) return refusal('code.not_built', 'The build this app pins is not there any more. Build the code again, then publish.');
    if (build.status !== 'ok') return refusal('code.build_failed', 'The code of this app does not build. Fix the errors the build shows, then publish.');
    const model = await dataModelOf(input);
    if (pin.schema !== schemaHash(def.codeComponents) || !await buildMatches({ appId: input.appId, store, def, dataModel: model, packages }, build)) {
        return refusal('code.build_stale', 'The code was built for an older version of its components or data model. Build it again, then publish.');
    }
    if (!await librariesAvailable(input)) {
        return refusal('code.build_stale', 'A pinned library release is unavailable in this organisation. Select an available release and build again.');
    }
    if (pin.bundle !== build.artifacts.bundle || pin.tree !== build.treeHash || !await intactProject(store, input.appId, build)) {
        return refusal('code.build_stale', 'The project files no longer match the tested build. Build the project again, then publish.');
    }
    const issue = await designRefusal(def, input.appId, store, build.artifacts.bundle, model);
    if (issue) return refusal('code.design_changed', issue);
    return null;
}
