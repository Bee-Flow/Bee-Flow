/**
 * The pin of an app on the libraries of its organisation, and the names a library has. A leaf of the
 * code modules (it imports nothing of them), so the definition's canonicalisation can read it.
 *
 *   isLibraryName(name)           lower-case letters, digits and "-", 2 to 40 characters
 *   canonLibraryPins(value, push) `{ name: "sha256:<hex>" }`: names to release hashes, nothing else
 *   libraryPinsOf(def)            the pins a definition holds
 *   libraryIdPart(pins)           what the pins add to a build id (nothing for an app without any)
 *   librariesPerApp()             STUDIO_APP_CODE_LIBRARIES_PER_APP, 0 = unlimited
 */

import { envInt } from '../../utils/envNumber.mts';

type Obj = Record<string, unknown>;
type Push = (code: string, path: string, message: string) => void;

/** The import prefix of a library: `@org/<name>`. */
export const LIBRARY_PREFIX = '@org/';
const NAME_MAX = 40;
const HASH_PREFIX = 'sha256:';

const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

function isReleaseHash(v: unknown): v is string {
    if (typeof v !== 'string' || v.length !== HASH_PREFIX.length + 64 || !v.startsWith(HASH_PREFIX)) return false;
    for (const ch of v.slice(HASH_PREFIX.length)) if (!((ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f'))) return false;
    return true;
}

/** A name: lower-case letters, digits and "-", starting with a letter, 2 to 40 characters. */
export function isLibraryName(name: unknown): name is string {
    if (typeof name !== 'string' || name.length < 2 || name.length > NAME_MAX) return false;
    if (name[0] < 'a' || name[0] > 'z') return false;
    for (const ch of name) {
        if (!((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch === '-')) return false;
    }
    return name[name.length - 1] !== '-';
}

/** STUDIO_APP_CODE_LIBRARIES_PER_APP: how many libraries one app pins; 0 = unlimited. */
export function librariesPerApp(): number {
    return envInt('STUDIO_APP_CODE_LIBRARIES_PER_APP', 20, { min: 0 });
}

/** The pin of an app on its libraries, `{ name: "sha256:<hex>" }`: names to release hashes, nothing else. */
export function canonLibraryPins(value: unknown, push: Push): Record<string, string> | undefined {
    if (!isObject(value)) {
        push('code.libraries_invalid', 'code.libraries', 'libraries is { <library name>: "sha256:<hex>" } — dropped.');
        return undefined;
    }
    const out: Record<string, string> = {};
    const cap = librariesPerApp();
    for (const name of Object.keys(value).sort()) {
        const hash = value[name];
        if (!isLibraryName(name) || !isReleaseHash(hash)) {
            push('code.libraries_entry_invalid', `code.libraries.${name.slice(0, 60)}`, 'A library pin is a library name and the "sha256:<hex>" of one of its releases — dropped.');
            continue;
        }
        if (cap > 0 && Object.keys(out).length >= cap) {
            push('code.libraries_too_many', 'code.libraries', `An app pins at most ${cap} libraries (STUDIO_APP_CODE_LIBRARIES_PER_APP) — the rest were dropped.`);
            break;
        }
        out[name] = hash;
    }
    return Object.keys(out).length ? out : undefined;
}

/** The library pins a definition holds (empty when it has none). */
export function libraryPinsOf(def: unknown): Record<string, string> {
    const code = isObject(def) && isObject(def.code) ? def.code : null;
    const pins = code && isObject(code.libraries) ? code.libraries : {};
    const out: Record<string, string> = {};
    for (const name of Object.keys(pins).sort()) if (typeof pins[name] === 'string') out[name] = pins[name] as string;
    return out;
}

/** The part of a build id the library pins make: nothing for an app without one, so older ids stay what they were. */
export function libraryIdPart(pins: Record<string, string>): string | null {
    const names = Object.keys(pins).sort();
    return names.length ? JSON.stringify(names.map((n) => [n, pins[n]])) : null;
}

