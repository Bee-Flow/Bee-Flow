/**
 * Text read out of an Office file's metadata, made safe to hand on, and the caps
 * (OFFICE_INSPECT_MAX_CHARS, OFFICE_INSPECT_MAX_ROWS) a metadata result keeps to.
 *
 * Whatever a property holds is only ever text: markup in a value stays as
 * written, and control characters are dropped. Nothing here is interpreted.
 */
import { officeEditLimits } from './limits.mts';

function isControl(code: number): boolean {
    if (code === 0x9 || code === 0xa || code === 0xd) return false;
    return code < 0x20 || (code >= 0x7f && code <= 0x9f);
}

/** The value without control characters (tab, line feed and carriage return stay). */
export function cleanText(value: string): string {
    let out = '';
    for (let i = 0; i < value.length; i += 1) {
        if (!isControl(value.charCodeAt(i))) out += value[i];
    }
    return out;
}

/** The caps of one metadata result (characters in all, items per list); a cap of 0 means unlimited. */
export class TextBudget {
    readonly #maxChars: number;
    readonly #maxItems: number;
    #chars = 0;
    readonly #items = new Map<string, number>();
    /** True once a value was cut short or an item was left out. */
    truncated = false;

    constructor(caps: { maxChars: number; maxItems: number } = budgetFromEnv()) {
        this.#maxChars = caps.maxChars;
        this.#maxItems = caps.maxItems;
    }

    /** The cleaned value, cut to what is left of the character budget. */
    text(value: string): string {
        const clean = cleanText(value);
        if (this.#maxChars <= 0) return clean;
        const room = Math.max(0, this.#maxChars - this.#chars);
        if (clean.length > room) {
            this.truncated = true;
            this.#chars = this.#maxChars;
            return clean.slice(0, room);
        }
        this.#chars += clean.length;
        return clean;
    }

    /** True when one more item fits in the named list (each list has its own cap); counts it. Otherwise marks the result truncated. */
    item(list: string): boolean {
        const count = this.#items.get(list) ?? 0;
        if (this.#maxItems > 0 && count >= this.#maxItems) {
            this.truncated = true;
            return false;
        }
        this.#items.set(list, count + 1);
        return true;
    }
}

function budgetFromEnv(): { maxChars: number; maxItems: number } {
    const limits = officeEditLimits();
    return { maxChars: limits.inspectMaxChars, maxItems: limits.inspectMaxRows };
}

/** A whole number from text of digits only; undefined for anything else. */
export function toCount(value: string | undefined): number | undefined {
    if (value === undefined) return undefined;
    const text = value.trim();
    if (text === '' || text.length > 15) return undefined;
    for (let i = 0; i < text.length; i += 1) {
        const ch = text[i] as string;
        if (ch < '0' || ch > '9') return undefined;
    }
    return Number(text);
}
