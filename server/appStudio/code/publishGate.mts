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
import type { CodeStore } from '../../stores/studioAppCode/codeStore.mts';
import { expectedBuildId } from './buildWorker.mts';
import { refreshVendorSettings } from './vendorPackage.mts';
import { isObject } from './codeComponents.mts';
import { defaultCodeStore } from './codeTree.mts';

const nodeRequire = createRequire(import.meta.url);

export interface GateInput {
    appId: string;
    ownerId: string;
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

async function refusalOf(input: GateInput): Promise<GateRefusal | null> {
    if (!usesCode(input.def)) return null;
    await refreshVendorSettings();
    const def = input.def as Record<string, unknown>;
    const pin = isObject(def.code) ? def.code : {};
    if (typeof pin.build !== 'string') return refusal('code.not_built', 'The code of this app has not been built yet. Build it, then publish.');
    const build = await (input.store || defaultCodeStore()).getBuild(input.appId, pin.build);
    if (!build) return refusal('code.not_built', 'The build this app pins is not there any more. Build the code again, then publish.');
    if (build.status !== 'ok') return refusal('code.build_failed', 'The code of this app does not build. Fix the errors the build shows, then publish.');
    if (expectedBuildId(def, await dataModelOf(input)) !== pin.build) {
        return refusal('code.build_stale', 'The code was built for an older version of its components or data model. Build it again, then publish.');
    }
    return null;
}
