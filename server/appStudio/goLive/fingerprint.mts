/**
 * The fingerprint of what goes live: one sha256 over the definition (hashDefinition), the data
 * model (including active rules), the source tree, build, bundle, toolchain and policy,
 * every test with its revision, the test data and the approved screen baselines (each null without
 * any, so an app without them keeps its fingerprint). A green
 * report for the same fingerprint is reused instead of running the round again.
 *
 * The version of Bee Flow itself is NOT in it: a new release does not make a report stale. The
 * report records it next to the fingerprint (platformVersion), for a person to read.
 */

import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { hashDefinition } from '../../core/packaging/definitionHash.mts';
import { activeRules } from '../activeRules.mts';

const nodeRequire = createRequire(import.meta.url);

export type FingerprintInput = {
    def: unknown;
    model: unknown;
    buildId?: string | null;
    tests?: Array<{ id: string; revision: number }>;
    testData?: string | null;
    baselines?: string | null;
    policy?: unknown;
    toolchain?: string | null;
};

export type FingerprintParts = {
    definition: string; model: string; build: string | null; tests: string; testData: string | null; baselines: string | null;
    tree?: string; bundle?: string; toolchain?: string; rules?: string; policy?: string;
};

const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Unactivated edits belong to the rules editor. Only the active set runs in the app or its twin. */
export function releaseModel(value: unknown): unknown {
    if (!object(value) || !object(value.businessRules)) return value ?? {};
    const model = { ...value };
    const active = activeRules(value);
    if (active) model.businessRules = active;
    else delete model.businessRules;
    return model;
}

function codePin(def: unknown): Record<string, unknown> {
    return object(def) && object(def.code) ? def.code : {};
}

type BuildSource = (def: unknown) => string | null;
let buildSource: BuildSource | null = null;

/** The part that builds an app's code registers how to read the build id a definition pins. */
export function registerBuildSource(source: BuildSource | null): void {
    buildSource = source;
}

/** The build id a definition pins, or null while there is no code build. */
export function buildIdOf(def: unknown): string | null {
    const { build } = codePin(def);
    return buildSource ? buildSource(def) : typeof build === 'string' ? build : null;
}

function testsHash(tests: Array<{ id: string; revision: number }>): string {
    const text = [...tests].sort((a, b) => a.id.localeCompare(b.id)).map((t) => `${t.id}@${t.revision}`).join('\n');
    return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

/** The fingerprint and its parts (the parts go in the report, so a person sees what changed). */
export function fingerprintOf(input: FingerprintInput): { fingerprint: string; parts: FingerprintParts } {
    const model = releaseModel(input.model);
    const { tree, bundle } = codePin(input.def);
    const parts: FingerprintParts = {
        definition: hashDefinition(input.def ?? {}),
        model: hashDefinition(model),
        build: input.buildId === undefined ? buildIdOf(input.def) : input.buildId,
        tests: testsHash(input.tests ?? []),
        testData: input.testData ?? null,
        baselines: input.baselines ?? null,
        ...(typeof tree === 'string' ? { tree } : {}),
        ...(typeof bundle === 'string' ? { bundle } : {}),
        ...(input.toolchain ? { toolchain: input.toolchain } : {}),
        ...(object(model) && object(model.businessRules) ? { rules: hashDefinition(model.businessRules) } : {}),
        ...(input.policy ? { policy: hashDefinition(input.policy) } : {}),
    };
    const fingerprint = digest(parts);
    return { fingerprint, parts };
}

function digest(parts: FingerprintParts): string {
    return crypto.createHash('sha256').update(JSON.stringify(parts), 'utf8').digest('hex');
}

/** A full report depends on every saved test. The status of one test depends only on its own revision. */
export function withTestSet(release: FingerprintParts, tests: Array<{ id: string; revision: number }>) {
    const parts = { ...release, tests: testsHash(tests) };
    return { parts, fingerprint: digest(parts) };
}

/** The version of Bee Flow that wrote a report: recorded, never part of the fingerprint. */
export function platformVersion(): string {
    try {
        const info = nodeRequire('../../utils/buildInfo') as { APP_BUILD_SHA?: string };
        return info.APP_BUILD_SHA || 'dev';
    } catch {
        return 'dev';
    }
}
