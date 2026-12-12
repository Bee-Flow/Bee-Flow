/**
 * The fingerprint of what goes live: one sha256 over the definition (hashDefinition), the data
 * model (the same key-sorted hash), the build of the app's code (once code components exist),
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

const nodeRequire = createRequire(import.meta.url);

export type FingerprintInput = {
    def: unknown;
    model: unknown;
    buildId?: string | null;
    tests?: Array<{ id: string; revision: number }>;
    testData?: string | null;
    baselines?: string | null;
};

export type FingerprintParts = { definition: string; model: string; build: string | null; tests: string; testData: string | null; baselines: string | null };

type BuildSource = (def: unknown) => string | null;
let buildSource: BuildSource | null = null;

/** The part that builds an app's code registers how to read the build id a definition pins. */
export function registerBuildSource(source: BuildSource | null): void {
    buildSource = source;
}

/** The build id a definition pins, or null while there is no code build. */
export function buildIdOf(def: unknown): string | null {
    return buildSource ? buildSource(def) : null;
}

function testsHash(tests: Array<{ id: string; revision: number }>): string {
    const text = [...tests].sort((a, b) => a.id.localeCompare(b.id)).map((t) => `${t.id}@${t.revision}`).join('\n');
    return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

/** The fingerprint and its parts (the parts go in the report, so a person sees what changed). */
export function fingerprintOf(input: FingerprintInput): { fingerprint: string; parts: FingerprintParts } {
    const parts: FingerprintParts = {
        definition: hashDefinition(input.def ?? {}),
        model: hashDefinition(input.model ?? {}),
        build: input.buildId === undefined ? buildIdOf(input.def) : input.buildId,
        tests: testsHash(input.tests ?? []),
        testData: input.testData ?? null,
        baselines: input.baselines ?? null,
    };
    const fingerprint = crypto.createHash('sha256').update(JSON.stringify(parts), 'utf8').digest('hex');
    return { fingerprint, parts };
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
