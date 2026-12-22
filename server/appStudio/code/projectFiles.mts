/**
 * The storage format is still a text tree. Source, JSON, CSS and SVG are UTF-8.
 * A binary asset is a canonical data URL with the media type pinned to its suffix.
 * The same validation applies to app files, organisation releases and stored revisions.
 */
import path from 'node:path';
import { ENTRY, LIBRARY_DIR } from '../../shared/appCode/build.mjs';
export { ENTRY, LIBRARY_DIR };

const MEDIA: Readonly<Record<string, string>> = Object.freeze({
    '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
    '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif',
    '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
});
export const CODE_EXTENSIONS: readonly string[] = Object.freeze(['.ts', '.tsx', '.json', '.css', ...Object.keys(MEDIA)]);
export const ENV_FILE = 'beeflow-env.d.ts';
export const CHECK_FILE = '__check.ts';
export const GENERATED_NAMES: readonly string[] = Object.freeze([
    ENV_FILE, CHECK_FILE, ENTRY, 'tsconfig.json', 'jsconfig.json', 'package.json', 'package-lock.json',
    'node_modules', 'vite.config.ts', 'postcss.config.ts',
]);
export const RESERVED_NAMES: readonly string[] = Object.freeze([...GENERATED_NAMES, LIBRARY_DIR]);
const RESERVED = new Set(RESERVED_NAMES.map((s) => s.toLowerCase()));
const DECLARATIONS = ['.css', '.json', ...Object.keys(MEDIA)].map((suffix) => `.d${suffix}.ts`);
export type CodeFileReason = 'path' | 'extension' | 'spaces' | 'reserved' | 'text' | 'budget';

export function assetMedia(file: string): string | undefined {
    return MEDIA[path.posix.extname(file)];
}

export function asAssetUrl(file: string, text: string): string {
    return file.endsWith('.svg') ? `data:image/svg+xml;base64,${Buffer.from(text).toString('base64')}` : text;
}

function assetProblem(file: string, text: string): string | null {
    if (file.endsWith('.json')) {
        try {
            JSON.parse(text);
        } catch {
            return 'Check the JSON syntax of this file.';
        }
    }
    const media = assetMedia(file);
    if (!media || file.endsWith('.svg')) return null;
    const prefix = `data:${media};base64,`;
    const value = text.slice(prefix.length);
    if (text.startsWith(prefix) && value && Buffer.from(value, 'base64').toString('base64') === value) return null;
    return `A ${path.posix.extname(file)} file must be a data URL starting with "${prefix}" and containing valid base64 bytes.`;
}

/** Query syntax, control characters, hidden paths and Vite virtual ids are never file names. */
export function projectPath(file: unknown): file is string {
    if (typeof file !== 'string' || !file || file.length > 200) return false;
    if ([...file].some((c) => c < ' ' || '\\?:#%*<>|"'.includes(c))) return false;
    return file.split('/').every((s) => s && !s.startsWith('.') && !s.endsWith('.'));
}

export function codeFileRefusal(file: unknown, text: unknown): { reason: CodeFileReason; error: string } | null {
    if (!projectPath(file)) return { reason: 'path', error: 'Use a relative path with "/" between folders and no "." or ".." segments, such as components/OrderTimeline/index.tsx.' };
    if (!CODE_EXTENSIONS.some((ext) => file.endsWith(ext))) return { reason: 'extension', error: `A code file ends in one of ${CODE_EXTENSIONS.join(', ')}.` };
    if ([...file].some((c) => c.trim() === '')) return { reason: 'spaces', error: 'A path has no spaces, such as components/OrderTimeline/index.tsx.' };
    const reserved = file.split('/').find((s) => RESERVED.has(s.toLowerCase()));
    if (reserved || DECLARATIONS.some((suffix) => file.endsWith(suffix))) return { reason: 'reserved', error: `${reserved || file} is reserved for the compiler. Pick another name.` };
    if (typeof text !== 'string') return { reason: 'text', error: 'The text of a file is a string.' };
    const error = assetProblem(file, text);
    return error ? { reason: 'text', error } : null;
}
