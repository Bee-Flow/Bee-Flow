/**
 * The register of app parts: what travels with an app besides its definition, its data model,
 * its datasets and its uploaded files. An app export (appExport.js) and import (appPortability.js),
 * a template (templateCapture.js, templatePortability.js, the template store and its install) and
 * a Solution (projects/packaging: capture, install, upgrade) all carry every part named here,
 * under the part's own key, through the four functions below. A new part is one entry in PARTS.
 *
 *   PART_KEYS                         the keys the parts use in a template, an archive or a Solution app
 *   pickParts(holder)                 the non-empty parts of an object, to copy into a payload
 *   captureAppParts(appId)            every part of a live app, as it travels
 *   sanitizeAppParts(raw, definition) what a file carries, decided again (pure): { parts, warnings, counts }
 *   installAppParts(appId, raw, definition, userId)
 *                                     sanitized, then into a freshly created (or upgraded) app
 *
 * Every part leaves identity behind (ids, people, run state) and is decided again on the way in:
 * a file is a claim, whoever wrote it.
 *
 * The parts: `tests` (appTests/portable.mts), the saved tests as they are now (a template and a
 * Solution carry them only when the person chose so: `captureAppParts(appId, { tests })`); `code`
 * (code/codeTree.mts), the files of the code tree the definition pins, built again on install;
 * `warehouseSources` (warehouse/dataModelPart.mts), the sources of the data model, which arrive paused;
 * `warehouseModels` (the same file), its model tables, which arrive empty and the new owner's alone.
 * `testData` (appTests/testDataPart.mts), the test data and personas, checked against the data model there;
 * `baselines` (appTests/baselinePart.mts), the approved looks of the screen tests, which follow the tests and
 * arrive as proposals.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
type Portable = typeof import('./appTests/portable.mts');
const portable = (): Portable => nodeRequire('./appTests/portable.mts') as Portable;
type CodeTree = typeof import('./code/codeTree.mts');
const codeTree = (): CodeTree => nodeRequire('./code/codeTree.mts') as CodeTree;
type WarehousePart = typeof import('./warehouse/dataModelPart.mts');
const warehouse = (): WarehousePart => nodeRequire('./warehouse/dataModelPart.mts') as WarehousePart;
type BaselinePart = typeof import('./appTests/baselinePart.mts');
const baselines = (): BaselinePart => nodeRequire('./appTests/baselinePart.mts') as BaselinePart;
type TestDataPart = typeof import('./appTests/testDataPart.mts');
const testData = (): TestDataPart => nodeRequire('./appTests/testDataPart.mts') as TestDataPart;

export interface AppPart {
    key: string;
    capture(appId: string, choice: CaptureChoice): Promise<unknown[]>;
    sanitize(raw: unknown, definition: unknown): { items: unknown[]; warnings: string[] };
    install(appId: string, items: unknown[], userId: string, definition: unknown): Promise<{ added: number; warnings: string[] }>;
}

const PARTS: readonly AppPart[] = Object.freeze([
    {
        key: 'tests',
        capture: (appId: string) => portable().captureTests(appId),
        sanitize: (raw: unknown, definition: unknown) => {
            const out = portable().sanitizeTests(raw, definition);
            return { items: out.tests, warnings: out.warnings };
        },
        install: async (appId: string, items: unknown[], userId: string) => {
            const refused: string[] = [];
            const added = await portable().installTests(appId, items as import('./appTests/portable.mts').PortableTest[], userId, undefined, { onRefused: (s) => refused.push(`Some tests were left out: ${s}`) });
            return { added, warnings: [...refused, ...(added ? [`${added} test(s) arrived unconfirmed: each counts as coverage once a person confirms what it is for, in the Tests view.`] : [])] };
        },
    },
    {
        // The looks a person approved for the screen tests (appTests/baselinePart.mts): they follow the tests, and arrive as proposals.
        key: 'baselines',
        capture: (appId: string) => baselines().captureBaselines(appId),
        sanitize: (raw: unknown) => baselines().sanitizeBaselines(raw),
        install: (appId: string, items: unknown[]) => baselines().installBaselines(appId, items as import('./appTests/baselinePart.mts').BaselineItem[]),
    },
    {
        key: 'code',
        capture: (appId: string) => codeTree().captureCodePart(appId),
        sanitize: (raw: unknown) => codeTree().sanitizeCodePart(raw),
        install: (appId: string, items: unknown[], userId: string) => codeTree().installCodePart(appId, items as import('./code/codeTree.mts').CodePartFile[], userId),
    },
    {
        // The sources of the data model (warehouse/dataModelPart.mts): they arrive paused.
        key: 'warehouseSources',
        capture: (appId: string) => warehouse().captureSources(appId),
        sanitize: (raw: unknown) => warehouse().sanitizeSources(raw),
        install: (appId: string, items: unknown[], userId: string) => warehouse().installSources(appId, items as import('./warehouse/dataModelPart.mts').SourceItem[], userId),
    },
    {
        // The model tables of the data model (warehouse/dataModelPart.mts): empty, and the new owner's alone.
        key: 'warehouseModels',
        capture: (appId: string) => warehouse().captureModelTables(appId),
        sanitize: (raw: unknown) => warehouse().sanitizeModelTables(raw),
        install: (appId: string, items: unknown[], userId: string) => warehouse().installModelTables(appId, items as import('./warehouse/dataModelPart.mts').ModelItem[], userId),
    },
    {
        // The test data and personas (appTests/testDataPart.mts): what the tests start from.
        key: 'testData',
        capture: async (appId: string, choice: CaptureChoice) => {
            const items = await testData().captureTestData(appId);
            return choice.keepGroups ? items : testData().withoutPersonaGroups(items);
        },
        sanitize: (raw: unknown) => testData().sanitizeTestData(raw),
        install: (appId: string, items: unknown[], userId: string, definition: unknown) => testData().installTestData(appId, items as import('./appTests/testDataPart.mts').TestDataItem[], userId, definition),
    },
]);

export const PART_KEYS: readonly string[] = Object.freeze(PARTS.map((p) => p.key));

const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The parts an object holds, non-empty lists only, so a payload without them stays the bytes it was. */
export function pickParts(holder: unknown): Obj {
    if (!isObject(holder)) return {};
    const out: Obj = {};
    for (const key of PART_KEYS) {
        const v = holder[key];
        if (Array.isArray(v) && v.length) out[key] = v;
    }
    return out;
}

/**
 * What a capture leaves out: `tests: false`, the saved tests, their baselines and the test data
 * (a template or a Solution without the choice). The group ids of personas name groups of this
 * organisation: they travel only with `keepGroups` (a release to the Solution's own stages, which
 * keeps the role mapping by group too); otherwise a persona arrives without groups and takes the
 * default role until the new owner gives it a group.
 */
export type CaptureChoice = { tests?: boolean; keepGroups?: boolean };

const TEST_PARTS: readonly string[] = Object.freeze(['tests', 'baselines', 'testData']);

/**
 * Every part of a live app. A part that cannot be read is left out and said, never fatal. Tests
 * that travel are said with their count: they can hold values read from the app's rows.
 */
export async function captureAppParts(appId: string, choice: CaptureChoice = {}): Promise<{ parts: Obj; warnings: string[] }> {
    const parts: Obj = {};
    const warnings: string[] = [];
    for (const part of PARTS) {
        if (TEST_PARTS.includes(part.key) && choice.tests === false) continue;
        try {
            const items = await part.capture(appId, choice);
            if (items.length) parts[part.key] = items;
            if (part.key === 'tests' && items.length) {
                warnings.push(`${items.length} saved test(s) travel with it. Their test values and expected outcomes can hold values from the app's data.`);
            }
        } catch (e) {
            warnings.push(`The ${part.key} of this app could not be read and are left out: ${(e as Error)?.message ?? String(e)}`);
        }
    }
    return { parts, warnings };
}

/** The parts of `raw` (a template, an archive's template block, a Solution app) decided again. */
export function sanitizeAppParts(raw: unknown, definition: unknown): { parts: Obj; warnings: string[]; counts: Record<string, number> } {
    const holder = isObject(raw) ? raw : {};
    const parts: Obj = {};
    const warnings: string[] = [];
    const counts: Record<string, number> = {};
    for (const part of PARTS) {
        if (holder[part.key] === undefined) continue;
        const out = part.sanitize(holder[part.key], definition);
        if (out.items.length) {
            parts[part.key] = out.items;
            counts[part.key] = out.items.length;
        }
        warnings.push(...out.warnings);
    }
    return { parts, warnings, counts };
}

/**
 * The parts of `raw` into the app `appId`: sanitized here whatever the caller did, so a path
 * that forgot to is still safe. Returns how many of each landed and what the person is told.
 */
export async function installAppParts(appId: string, raw: unknown, definition: unknown, userId: string): Promise<{ installed: Record<string, number>; warnings: string[] }> {
    const { parts, warnings } = sanitizeAppParts(raw, definition);
    const installed: Record<string, number> = {};
    for (const part of PARTS) {
        const items = parts[part.key];
        if (!Array.isArray(items) || !items.length) continue;
        try {
            const out = await part.install(appId, items, userId, definition);
            installed[part.key] = out.added;
            warnings.push(...out.warnings);
        } catch (e) {
            warnings.push(`The ${part.key} could not be installed: ${(e as Error)?.message ?? String(e)}`);
        }
    }
    return { installed, warnings };
}
