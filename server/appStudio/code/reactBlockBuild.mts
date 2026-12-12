/**
 * The server builds every react_block itself: whatever `compiled`, `compileError` or
 * `compiledFor` a definition brings is thrown away, and each block's source is compiled here
 * (shared/cmsReact/compile.mjs through stores/cms/reactBlock.mts: native esbuild, cached by
 * the source's sha256) and stamped with buildStamp(source, REACT_TOOLCHAIN)
 * (customBlock/reactBlockShape.mts).
 *
 *   await buildReactBlocks(def)   // in place; → { built, failed, blocks: [{ nodeId, ok, error? }] }
 *
 * Every way a definition comes into this server calls it before the write: the editor's save
 * (PUT /api/studio-apps/:id/definition), a new app from a template, an app archive import, a
 * template import (the gallery copy), a template upgrade, a Solution install or upgrade (projects/packaging, through
 * projects/appDefinitionGate.mts) and every builder tool (builderTools/persistence.js). So a
 * `compiled` that does not belong to the source shown next to it is never stored.
 *
 * REACT_TOOLCHAIN names the compiler and the version of the compile rules: esbuild's version
 * and a short sha256 of compile.mjs. A new compiler or new rules give a new stamp, so a block
 * can tell which compiler built it (customBlock/reactBlockShape.mts stampToolchain).
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileReactSource } from '../../stores/cms/reactBlock.mts';
import { buildStamp } from '../customBlock/reactBlockShape.mts';

const nodeRequire = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const COMPILE_RULES = path.join(HERE, '..', '..', 'shared', 'cmsReact', 'compile.mjs');
const COMPILE_ERROR_MAX = 4000;

export interface BlockBuild {
    nodeId: string;
    ok: boolean;
    error?: string;
}

export interface BuildReport {
    built: number;
    failed: number;
    blocks: BlockBuild[];
}

let toolchain: string | null = null;

/** `esbuild-<version>+rules-<12 hex of compile.mjs>`: the compiler a stamp names. */
export function reactToolchain(): string {
    if (toolchain) return toolchain;
    const esbuild = nodeRequire('esbuild') as { version: string };
    const rules = createHash('sha256').update(readFileSync(COMPILE_RULES)).digest('hex').slice(0, 12);
    toolchain = `esbuild-${esbuild.version}+rules-${rules}`;
    return toolchain;
}

function isObject(v: unknown): v is Record<string, unknown> {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Every react_block node anywhere in `value` (screens, sections, children, and any other place
 * a node can sit), with its `props.block` object. A deep walk: a node a later version puts in a
 * new place is built too, never skipped.
 */
export function reactBlockNodes(value: unknown): Array<{ node: Record<string, unknown>; block: Record<string, unknown> }> {
    const out: Array<{ node: Record<string, unknown>; block: Record<string, unknown> }> = [];
    const seen = new Set<unknown>();
    const visit = (v: unknown): void => {
        if (v === null || typeof v !== 'object' || seen.has(v)) return;
        seen.add(v);
        if (Array.isArray(v)) { for (const item of v) visit(item); return; }
        const obj = v as Record<string, unknown>;
        if (obj.type === 'react_block' && isObject(obj.props) && isObject(obj.props.block)) {
            out.push({ node: obj, block: obj.props.block });
        }
        for (const child of Object.values(obj)) visit(child);
    };
    visit(value);
    return out;
}

/** Compile one block's source into it, in place: the outcome and its stamp, nothing that came with it. */
export async function buildBlock(block: Record<string, unknown>): Promise<{ ok: boolean; error: string; diagnostics: Array<{ line: number; column: number; text: string }> }> {
    delete block.compiled;
    delete block.compileError;
    delete block.compiledFor;
    const source = typeof block.source === 'string' ? block.source : '';
    if (!source.trim()) return { ok: false, error: 'The block has no source yet.', diagnostics: [] };
    const outcome = await compileReactSource(source);
    block.compiledFor = buildStamp(source, reactToolchain());
    if (outcome.ok) block.compiled = outcome.code;
    else block.compileError = outcome.error.slice(0, COMPILE_ERROR_MAX);
    return { ok: outcome.ok, error: outcome.ok ? '' : outcome.error, diagnostics: outcome.diagnostics };
}

/** Build every react_block of a definition, in place. Never throws for a block that does not compile. */
export async function buildReactBlocks(def: unknown): Promise<BuildReport> {
    const report: BuildReport = { built: 0, failed: 0, blocks: [] };
    for (const { node, block } of reactBlockNodes(def)) {
        const nodeId = typeof node.id === 'string' ? node.id : '';
        const outcome = await buildBlock(block);
        const source = typeof block.source === 'string' ? block.source : '';
        if (!source.trim()) continue;
        if (outcome.ok) report.built += 1; else report.failed += 1;
        report.blocks.push(outcome.ok ? { nodeId, ok: true } : { nodeId, ok: false, error: outcome.error.split('\n')[0] });
    }
    return report;
}
