/**
 * React block: the one prop of a `react_block` node, `props.block`, cleaned.
 *
 *   block: {
 *     source: 'export default function Sim({ rate, emit }) { … }',  // one TSX file, default export
 *     css?: '.sim { … }',                                          // the block's stylesheet
 *     inputs?: { rate: { kind: 'formula', expr: 'vars.rate' } },   // name -> binding: all the component sees
 *     events?: { pick: 'act_x' },                                  // event name -> action (null: not wired)
 *     compiled?: '…',          // what the SERVER compiled from `source` (shared/cmsReact)
 *     compileError?: '…',      // why that compile failed
 *     compiledFor?: 'sha256:…@esbuild-…', // buildStamp(source, toolchain): what the two above belong to
 *   }
 *
 * This is the objectShape `reactBlock` (componentSpecs/objectShapes.js). The stylesheet, the
 * inputs and the events follow the custom_block's rules (./blockShape.mts). The canonicalizer is
 * synchronous and runs everywhere a definition is read (also on the phone), so it does not
 * compile. The server compiles every block itself on each way a definition comes in (the
 * editor's save, an import, a template, a Solution, every builder tool:
 * appStudio/code/reactBlockBuild.mts) and throws away whatever `compiled` came with it. When
 * the source changed by any other way, the stamp no longer matches and the compile outcome is
 * left out, so a block never draws code that belongs to another source.
 *
 * The stamp is sha256 over the compiler's name and version and the source, with that
 * toolchain written after the hash, so a stamp from an older compiler still proves which
 * source it belongs to. A stamp in the older short form (length and FNV-1a, `sourceStamp`)
 * is still read, so blocks compiled before the server built them keep drawing until their next
 * save. Neither is a secret: what keeps a forged `compiled` out is that every write path
 * compiles again, never the stamp.
 */

import { createHash } from 'node:crypto';
import { cleanBlockParts, reportUnknownKeys, type BlockParts } from './blockShape.mts';
import { reactSourceMaxChars } from './blockLimits.mts';

type Push = (code: string, path: string, message: string) => void;
export type ReactBlockValue = BlockParts & {
    source: string;
    compiled?: string;
    compileError?: string;
    compiledFor?: string;
};

export const REACT_BLOCK_KEYS: readonly string[] = Object.freeze(['source', 'css', 'inputs', 'events', 'compiled', 'compileError', 'compiledFor']);
/** The names a component reads besides its inputs: an input cannot take them. */
export const REACT_RESERVED_PROPS: readonly string[] = Object.freeze(['emit', 'children', 'key', 'ref']);
const COMPILE_ERROR_MAX = 4000;
const COMPILED_FACTOR = 4;

function isObject(v: unknown): v is Record<string, unknown> {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/**
 * The older, short fingerprint of a source text (its length and an FNV-1a hash of its UTF-16
 * units). Only read: a block stored with it keeps drawing until the server compiles it again.
 */
export function sourceStamp(source: string): string {
    let hash = 0x811c9dc5;
    for (let i = 0; i < source.length; i += 1) {
        hash ^= source.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return `${source.length.toString(36)}-${hash.toString(36)}`;
}

const STAMP_PREFIX = 'sha256:';
const HEX64 = 64;
const TOOLCHAIN_MAX = 80;

/** A toolchain name a stamp can carry: letters, digits, '.', '+', '-', '_'. */
function isToolchain(text: string): boolean {
    if (!text || text.length > TOOLCHAIN_MAX) return false;
    for (const ch of text) {
        const ok = (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || ch === '.' || ch === '+' || ch === '-' || ch === '_';
        if (!ok) return false;
    }
    return true;
}

/** `sha256:<hex>@<toolchain>`: sha256 over the toolchain and the source, the toolchain after it. */
export function buildStamp(source: string, toolchain: string): string {
    if (!isToolchain(toolchain)) throw new Error(`Not a toolchain name: ${JSON.stringify(toolchain)}`);
    const hex = createHash('sha256').update(`${toolchain}\n${source}`, 'utf8').digest('hex');
    return `${STAMP_PREFIX}${hex}@${toolchain}`;
}

/** The toolchain a stamp names, or '' for the older short stamp and anything else. */
export function stampToolchain(stamp: unknown): string {
    if (typeof stamp !== 'string' || !stamp.startsWith(STAMP_PREFIX)) return '';
    const at = stamp.indexOf('@');
    if (at !== STAMP_PREFIX.length + HEX64) return '';
    const toolchain = stamp.slice(at + 1);
    return isToolchain(toolchain) ? toolchain : '';
}

/** Whether `stamp` belongs to `source`: a sha256 stamp of any toolchain, or the older short one. */
export function stampMatches(source: string, stamp: unknown): boolean {
    if (!source || typeof stamp !== 'string') return false;
    const toolchain = stampToolchain(stamp);
    if (toolchain) return buildStamp(source, toolchain) === stamp;
    return stamp === sourceStamp(source);
}

function cleanSource(raw: unknown, path: string, push: Push): string {
    if (raw === undefined || raw === null) return '';
    if (typeof raw !== 'string') { push('block.invalid', path, 'source is a text (one TSX file); it was reset to empty.'); return ''; }
    const max = reactSourceMaxChars();
    if (raw.length > max) { push('block.too_long', path, `source is longer than ${max} characters; it was left out.`); return ''; }
    return raw;
}

type CompileParts = Pick<ReactBlockValue, 'compiled' | 'compileError' | 'compiledFor'>;

/** The compiled code and the error of a stamp that matches, each only when usable. */
function usableOutcome(raw: Record<string, unknown>, path: string, push: Push): CompileParts {
    const out: CompileParts = {};
    const compiledMax = reactSourceMaxChars() * COMPILED_FACTOR;
    if (typeof raw.compiled === 'string' && raw.compiled && raw.compiled.length <= compiledMax) out.compiled = raw.compiled;
    else if (raw.compiled !== undefined && raw.compiled !== '') push('block.invalid', `${path}.compiled`, 'compiled is not usable compiled code; it was left out.');
    if (typeof raw.compileError === 'string' && raw.compileError) out.compileError = raw.compileError.slice(0, COMPILE_ERROR_MAX);
    return out;
}

/**
 * `compiled`, `compileError` and `compiledFor`, kept only while they belong to `source`. Every
 * write path builds the blocks after this (code/reactBlockBuild.mts), so an outcome that does
 * not belong is dropped quietly when it carries no code (a compile error, or the reason the
 * editor was shown while code in apps is off); compiled code that does not belong is reported,
 * because nobody but the server should send it.
 */
function cleanCompiled(raw: Record<string, unknown>, source: string, path: string, push: Push): CompileParts {
    if (raw.compiled === undefined && raw.compileError === undefined && raw.compiledFor === undefined) return {};
    if (!stampMatches(source, raw.compiledFor)) {
        if (typeof raw.compiled === 'string' && raw.compiled) {
            push('block.stale_compile', `${path}.compiled`, 'The compiled code belongs to another source and was left out; the server compiles the block from its source when it saves. Send only the source.');
        }
        return {};
    }
    const out = usableOutcome(raw, path, push);
    if (out.compiled === undefined && out.compileError === undefined) return {};
    out.compiledFor = raw.compiledFor as string;
    return out;
}

/** Inputs named like a prop the frame hands the component itself are reported and left out. */
function withoutReservedInputs(parts: BlockParts, path: string, push: Push): BlockParts {
    if (!parts.inputs) return parts;
    const inputs = { ...parts.inputs };
    for (const name of REACT_RESERVED_PROPS) {
        if (!Object.hasOwn(inputs, name)) continue;
        push('block.name_invalid', `${path}.inputs.${name}`, `"${name}" is a prop the frame gives the component itself; the input was left out. Use another name.`);
        delete inputs[name];
    }
    const out = { ...parts };
    if (Object.keys(inputs).length) out.inputs = inputs; else delete out.inputs;
    return out;
}

/** The value of `props.block` of a react_block as it is stored; undefined when there is nothing usable. */
export function cleanReactBlock(raw: unknown, push: Push, path: string): ReactBlockValue | undefined {
    if (!isObject(raw)) { push('block.invalid', path, 'block is an object { source, css, inputs, events }; it was left out.'); return undefined; }
    reportUnknownKeys(raw, REACT_BLOCK_KEYS, path, push);
    const source = cleanSource(raw.source, `${path}.source`, push);
    const parts = withoutReservedInputs(cleanBlockParts(raw, push, path), path, push);
    return { source, ...parts, ...cleanCompiled(raw, source, path, push) };
}
