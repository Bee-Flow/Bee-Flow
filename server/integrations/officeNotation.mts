/**
 * Numbers the model may quote from a workbook, in the person's own notation: the lines office_edit and office_inspect
 * give for Excel cells carry stored values ("43359.1"), which the model would put next to the panel's "€ 43.359,10".
 *
 *   personLanguage(ctx)          the person's language: their account's preferred one, else the request's first
 *   localCellLines(lines, lang)  each plain number in a cell line ("B2 | 43359.1", "=SUM(B2:B6) → 47375.1") in the
 *                                language's separators ("43.359,1"), the same digits; formulas and quoted text as
 *                                they are
 *
 * Separators come from Intl, as the grid's ooxml/xlsx/displayLocale.mts takes them.
 */
import { createRequire } from 'node:module';
import { displayLanguage } from '../core/documents/ooxml/xlsx/displayLocale.mts';

const nodeRequire = createRequire(import.meta.url);

interface RequestLike { acceptsLanguages?: () => string[] }

/** The person's language ("nl", "en"). */
export async function personLanguage(ctx: { userId?: string | null; req?: unknown }, getUser?: (id: string) => Promise<{ preferredLocale?: string | null } | null>): Promise<string> {
    const read = getUser ?? (nodeRequire('../stores/userStore.js') as { getUser(id: string): Promise<{ preferredLocale?: string | null } | null> }).getUser;
    const user = ctx.userId ? await read(ctx.userId).catch(() => null) : null;
    if (user?.preferredLocale) return displayLanguage(user.preferredLocale);
    const req = ctx.req as RequestLike | undefined;
    const accepted = typeof req?.acceptsLanguages === 'function' ? req.acceptsLanguages().find((l) => l && l !== '*') : undefined;
    return displayLanguage(accepted ?? 'en');
}

const isPlainNumber = (text: string): boolean => {
    let digits = 0;
    let dots = 0;
    for (let i = 0; i < text.length; i += 1) {
        const ch = text[i] as string;
        if (ch >= '0' && ch <= '9') digits += 1;
        else if (ch === '.') dots += 1;
        else if (!(ch === '-' && i === 0)) return false;
    }
    return digits > 0 && dots <= 1 && !text.endsWith('.');
};

function localNumber(text: string, lang: string): string {
    if (!isPlainNumber(text)) return text;
    const dot = text.indexOf('.');
    const decimals = dot < 0 ? 0 : Math.min(20, text.length - dot - 1);
    const value = Number(text);
    if (!Number.isFinite(value) || Math.abs(value) >= 1e15) return text;
    return value.toLocaleString(lang, { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: true });
}

/** One field of a cell line: a number, "=formula → result", or anything else (left as it is). */
function localField(field: string, lang: string): string {
    const trimmed = field.trim();
    const arrow = trimmed.lastIndexOf(' → ');
    if (trimmed.startsWith('=') && arrow > 0) return field.replace(trimmed, `${trimmed.slice(0, arrow)} → ${localNumber(trimmed.slice(arrow + 3), lang)}`);
    return trimmed && isPlainNumber(trimmed) ? field.replace(trimmed, localNumber(trimmed, lang)) : field;
}

/** Cell lines ("ref | field | field") with their numbers in the language's notation; the first field (the ref) as it is. */
export function localCellLines(lines: readonly string[], lang: string): string[] {
    return lines.map((line) => {
        const fields = line.split(' | ');
        if (fields.length < 2) return line;
        return [fields[0] as string, ...fields.slice(1).map((f) => localField(f, lang))].join(' | ');
    });
}

/** The same for a block of lines. */
export function localCellText(text: string, lang: string): string {
    return localCellLines(text.split('\n'), lang).join('\n');
}
