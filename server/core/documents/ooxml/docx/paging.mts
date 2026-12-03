/**
 * Pages of inspect results (Word outline, PowerPoint slides), capped by
 * OFFICE_INSPECT_MAX_ROWS items and OFFICE_INSPECT_MAX_CHARS characters of JSON
 * (../limits.mts; 0 = no cap). A page always holds at least one item; the cursor
 * of the next page is the index of its first item, as a string.
 */
import { officeEditLimits } from '../limits.mts';

export interface PageCaps {
    maxItems: number;
    maxChars: number;
}

export function inspectCaps(): PageCaps {
    const limits = officeEditLimits();
    return { maxItems: limits.inspectMaxRows, maxChars: limits.inspectMaxChars };
}

/** A cursor from an earlier page: the index it names, 0 for none or anything else. */
export function cursorIndex(cursor: unknown): number {
    const n = typeof cursor === 'string' && cursor !== '' ? Number(cursor) : Number.NaN;
    return Number.isSafeInteger(n) && n >= 0 ? n : 0;
}

/** Items from `start` until a cap is reached. */
export function takePage<T>(items: readonly T[], start: number, caps: PageCaps): { items: T[]; nextCursor: string | null } {
    const out: T[] = [];
    let chars = 0;
    let at = start;
    for (; at < items.length; at += 1) {
        const size = JSON.stringify(items[at]).length;
        const full = (caps.maxItems > 0 && out.length >= caps.maxItems) || (caps.maxChars > 0 && chars + size > caps.maxChars);
        if (full && out.length) break;
        out.push(items[at] as T);
        chars += size;
    }
    return { items: out, nextCursor: at < items.length ? String(at) : null };
}

/** Text cut to `max` characters with an ellipsis (0 = no cut). */
export function clip(text: string, max: number): string {
    return max > 0 && text.length > max ? `${text.slice(0, Math.max(0, max - 1))}…` : text;
}
