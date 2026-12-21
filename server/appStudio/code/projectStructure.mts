/**
 * Studio's authoring rules apply to assistant changes, never to the compiler,
 * a person's files, an imported tree or a restored release. Keep a screen small
 * enough to change independently. Check the finished text of patches too.
 */
import { assetMedia } from './projectFiles.mts';
import { importSpecifiers } from './importSpecs.mts';

type Size = { lines: number; bytes: number };
const SINGLE = { lines: 90, bytes: 5 * 1024 };
const ENTRY = { lines: 160, bytes: 10 * 1024 };
const MODULE = { lines: 200, bytes: 12 * 1024 };
const CSS = { lines: 240, bytes: 16 * 1024 };

export const STRUCTURE_GUIDE = 'Keep each screen or control in components/<Name>/index.tsx. Compose small parts in ./parts/, state in ./hooks/, styles in ./*.module.css and shared logic in lib/. Check existing modules first. '
    + 'Use files:[{path:"./parts/Row.tsx",text:"…"}] with the entry in one call. Aim for 60–90 lines per file. Split substantial views before 90 lines or 5 KiB. Preserve features and edit IDs. Never minify to fit.';

export const STRUCTURE_REPAIR = '[STUDIO MODULES] A proposed file still needs to be split. The failed change was not saved. '
    + 'Resubmit the same component or path, including its imports and related files in the same call. Keep all requested functionality and check it again. '
    + STRUCTURE_GUIDE;

export function alongside(entry: string, file: string): string {
    // Resolve only the explicit prefix. projectPath still checks the unnormalised
    // result, including empty, dot and parent segments.
    if (!file.startsWith('./')) return file;
    return entry.slice(0, entry.lastIndexOf('/') + 1) + file.slice(2);
}

function measure(text: string): Size {
    // Editing a Studio-labelled button must not be costlier than creating it.
    const authored = text.replace(/ data-bf-(?:part="p|use="u)_[0-9a-f]{16}"/gu, '');
    return { lines: authored.split(/\r\n|[\n\r\u2028\u2029]/u).filter(line => line.trim()).length, bytes: Buffer.byteLength(authored) };
}

const within = (value: Size, max: Size) => value.lines <= max.lines && value.bytes <= max.bytes;
const entry = (path: string) => path === 'app/Root.tsx' || (path.startsWith('components/') && path.endsWith('/index.tsx'));

function hasLocalModule(text: string): boolean {
    return importSpecifiers(text).some(({ spec }) => {
        if (spec.endsWith('.json') || assetMedia(spec)) return false;
        return spec.startsWith('./') || spec.startsWith('../') || spec.startsWith('@/');
    });
}

function limitFor(path: string, text: string, size: Size) {
    if (path.endsWith('.css')) return CSS;
    if (!entry(path)) return MODULE;
    return within(size, ENTRY) && !within(size, SINGLE) && !hasLocalModule(text) ? SINGLE : ENTRY;
}

function code(path: string) {
    return path.endsWith('.ts') || path.endsWith('.tsx') || path.endsWith('.css');
}

type PriorSource = () => Promise<string | undefined>;

/** A legacy module can be reduced incrementally without forcing a rewrite.
 * Only consult its old blob on a violation. Long lines count towards the byte cap. */
export async function moduleProblem(path: string, text: string, previous?: PriorSource): Promise<string | null> {
    if (!code(path)) return null;
    if (!previous && !path.includes('/')) return `Place ${path} inside a feature folder or lib/ and update its imports.`;
    const size = measure(text);
    const limit = limitFor(path, text, size);
    if (within(size, limit)) return null;
    const original = await previous?.();
    if (original !== undefined) {
        const old = measure(original);
        const oldLimit = limitFor(path, original, old);
        if (!within(old, oldLimit) && within(size, old) && (limit !== SINGLE || !hasLocalModule(original))) return null;
    }
    const reason = limit === SINGLE ? 'This entry needs a separate local module.' : 'Extract a smaller module.';
    return `${path} has ${size.lines} non-empty lines and ${size.bytes} UTF-8 bytes (limit ${limit.lines} lines, ${limit.bytes} bytes). ${reason}`;
}
