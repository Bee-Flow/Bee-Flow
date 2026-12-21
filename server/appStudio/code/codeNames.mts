/** Names and content references used by the app project and its validators. */
import { createHash } from 'node:crypto';

const NAME_MAX = 60;
const HASH_PREFIX = 'sha256:';

/** A component name: PascalCase, letters and digits, at most 60 characters. */
export function isComponentName(name: unknown): name is string {
    if (typeof name !== 'string' || !name || name.length > NAME_MAX) return false;
    if (name[0] < 'A' || name[0] > 'Z') return false;
    for (const ch of name) {
        const ok = (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9');
        if (!ok) return false;
    }
    return true;
}

/** A prop, event, query, variable or target name: a plain identifier (letters, digits, _), at most 60. */
export function isMemberName(name: unknown): name is string {
    if (typeof name !== 'string' || !name || name.length > NAME_MAX) return false;
    for (let i = 0; i < name.length; i += 1) {
        const ch = name[i];
        const letter = (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_';
        if (!letter && !(i > 0 && ch >= '0' && ch <= '9')) return false;
    }
    return !['children', 'key', 'ref', 'emit'].includes(name);
}

/** `sha256:` and 64 lowercase hex characters. */
export function isHashRef(v: unknown): v is string {
    if (typeof v !== 'string' || v.length !== HASH_PREFIX.length + 64 || !v.startsWith(HASH_PREFIX)) return false;
    for (const ch of v.slice(HASH_PREFIX.length)) if (!((ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f'))) return false;
    return true;
}

export function hashRef(data: string | Buffer): string {
    return `${HASH_PREFIX}${createHash('sha256').update(data).digest('hex')}`;
}
