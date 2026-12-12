/**
 * A number a person types, read the way their language writes numbers. A Dutch screen shows 12.5 as
 * "12,5" and 1250 as "1.250", so in a Dutch session "12,5" is twelve and a half and "1.250,75" is
 * 1250.75; in English the signs swap.
 *
 * The other language's decimal sign is read as a decimal sign when it can be nothing else, as a
 * spreadsheet reads it: it occurs once, the text holds none of the session's own decimal sign, and
 * the number of digits after it is not three. So in a Dutch session "12.5", "0.5", ".5" and
 * "1.2345" are decimals (a thousands point is always followed by three digits), while "1.250" keeps
 * the Dutch reading, 1250; in English "12,5" is 12.5 and "1,250" is 1250. Only what cannot be read
 * is refused, with its reason: text written wholly in the other language's signs ("1,250.5" in
 * Dutch), and a whole number too long to keep exactly.
 *
 * Every place where a person types a value for a row reads it here: the rows view of the table
 * designer, a paste from a spreadsheet, and the number input of a running app. Pure: no React.
 */

const intlTag = (locale: string): string => (locale === 'en' ? 'en-GB' : locale || 'en-GB');

/** The decimal sign and the thousands sign of a locale ("," and "." in Dutch). */
export function numberSigns(locale: string): { decimal: string; group: string } {
    try {
        const parts = new Intl.NumberFormat(intlTag(locale)).formatToParts(12345.6);
        return {
            decimal: parts.find((p) => p.type === 'decimal')?.value ?? '.',
            group: parts.find((p) => p.type === 'group')?.value ?? ',',
        };
    } catch {
        return { decimal: '.', group: ',' };
    }
}

/** An example number written the way the locale writes it ("1.234,5" in Dutch), for a sentence. */
export function numberExample(locale: string): string {
    try {
        return new Intl.NumberFormat(intlTag(locale), { minimumFractionDigits: 1 }).format(1234.5);
    } catch {
        return '1234.5';
    }
}

/**
 * Why a typed text is no number: not one at all, one written in another language's signs, a whole
 * number too long to keep exactly, or decimals where only whole numbers go.
 */
export type NumberProblem = 'not_number' | 'other_signs' | 'too_long' | 'not_whole';
export type NumberRead = { ok: true; value: number | null } | { ok: false; problem: NumberProblem };

/** Characters compared one by one: the text is what a person typed, so no pattern is run over it. */
const isDigit = (c: string): boolean => c >= '0' && c <= '9';
const isDigits = (s: string): boolean => s.length > 0 && [...s].every(isDigit);
/** Without any space, the narrow and the no-break one included (thousands signs in some languages). */
const unspaced = (s: string): string => [...s].filter((c) => c.trim() !== '').join('');

/** No sign: a language that groups thousands with neither "." nor "," (a space, stripped before). */
const NONE = '\u0000';

/** The integer part without its thousands signs, when every group after the first has three digits. */
function ungrouped(intPart: string, group: string): string | null {
    if (!intPart.includes(group)) return isDigits(intPart) ? intPart : null;
    const [head, ...rest] = intPart.split(group);
    const grouped = isDigits(head) && head.length <= 3 && rest.every((g) => g.length === 3 && isDigits(g));
    return grouped ? [head, ...rest].join('') : null;
}

/** `body` as a JS number text ("1250.75") when it is a number written with these signs, else null. */
function strictDigits(body: string, decimal: string, group: string): string | null {
    const parts = body.split(decimal);
    if (parts.length > 2) return null;
    const [intPart, frac] = parts;
    if (frac !== undefined && !isDigits(frac)) return null;
    const whole = intPart === '' && frac !== undefined ? '0' : ungrouped(intPart, group);
    if (whole === null) return null;
    return frac === undefined ? whole : `${whole}.${frac}`;
}

/** The other language's decimal sign as a decimal sign, when it can be nothing else (see the top). */
function otherSignDecimal(body: string, decimal: string, other: string): string | null {
    const parts = body.split(other);
    if (parts.length !== 2 || body.includes(decimal)) return null;
    const [intPart, frac] = parts;
    if (frac.length === 3 || !isDigits(frac) || (intPart !== '' && !isDigits(intPart))) return null;
    return `${intPart || '0'}.${frac}`;
}

/** The digits of a typed number as a JS number text, or why it is none. */
function plainDigits(body: string, decimal: string, group: string): string | NumberProblem {
    const chars = [...body];
    if (!chars.every((c) => isDigit(c) || c === '.' || c === ',') || !chars.some(isDigit)) return 'not_number';
    const other = decimal === ',' ? '.' : ',';
    const loose = otherSignDecimal(body, decimal, other);
    if (loose !== null) return loose;
    const own = strictDigits(body, decimal, group === '.' || group === ',' ? group : NONE);
    if (own !== null) return own;
    return strictDigits(body, other, decimal) === null ? 'not_number' : 'other_signs';
}

/** A whole part longer than a number keeps exactly (more than 15 digits that do not survive): refused, never rounded. */
function keptExactly(digits: string, value: number): boolean {
    const whole = digits.split('.')[0].replace(/^0+/, '');
    if (whole.length <= 15) return true;
    return BigInt(Math.trunc(Math.abs(value))) === BigInt(whole);
}

/** A number that was read: refused when it is not finite, or has decimals where only whole numbers go. */
function checked(value: number, integer: boolean): NumberRead {
    if (!Number.isFinite(value)) return { ok: false, problem: 'not_number' };
    return integer && !Number.isInteger(value) ? { ok: false, problem: 'not_whole' } : { ok: true, value };
}

/** The sign a typed number starts with (a hyphen or a minus is negative), and what follows it. */
function signed(raw: string): { sign: 1 | -1; rest: string } {
    const first = raw[0];
    if (first === '-' || first === '−') return { sign: -1, rest: raw.slice(1) };
    return { sign: 1, rest: first === '+' ? raw.slice(1) : raw };
}

/** Reads `text` as the person's `locale` writes numbers; empty is no value. `integer`: whole numbers only. */
export function readNumber(text: unknown, locale: string, { integer = false }: { integer?: boolean } = {}): NumberRead {
    if (typeof text === 'number') return checked(text, integer);
    const raw = unspaced(String(text ?? ''));
    if (!raw) return { ok: true, value: null };
    const { decimal, group } = numberSigns(locale);
    const { sign, rest } = signed(raw);
    // A thousands sign that is neither "." nor "," (an apostrophe, a space) is only ever a thousands sign.
    const body = rest.split(group === '.' || group === ',' ? NONE : group).join('');
    const digits = plainDigits(body, decimal, group);
    if (digits === 'not_number' || digits === 'other_signs') return { ok: false, problem: digits };
    const value = sign * Number(digits);
    if (Number.isFinite(value) && !keptExactly(digits, value)) return { ok: false, problem: 'too_long' };
    return checked(value, integer);
}

/**
 * A stored number as the person types it, to edit: their decimal sign, no thousands signs and no
 * exponent ("1250,75", "0,0000001"), so an untouched value reads back as itself.
 */
export function numberDraft(value: unknown, locale: string): string {
    if (value === null || value === undefined || value === '') return '';
    const n = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(n)) return String(value);
    try {
        return new Intl.NumberFormat(intlTag(locale), { useGrouping: false, maximumFractionDigits: 20 }).format(n).replace('−', '-');
    } catch {
        return String(n).replace('.', numberSigns(locale).decimal);
    }
}
