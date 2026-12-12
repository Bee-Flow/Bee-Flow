/**
 * A cheap check of a column's values that needs no guard service: whether most filled values are
 * e-mail addresses, IBANs (with a valid check digit) or phone numbers. The register's scan uses it
 * next to the guard, so a column of e-mail addresses is proposed even when the guard does not answer.
 * Plain string operations, no regular expression over the values; answers a kind, never a value.
 */

/** Of the filled values, at least this share must match one pattern for the column to be proposed. */
const SHARE = 0.5;

const text = (v: unknown): string => (v === null || v === undefined ? '' : String(v).trim());

function isEmail(v: string): boolean {
    if (v.length > 254 || v.includes(' ')) return false;
    const at = v.indexOf('@');
    if (at < 1 || at !== v.lastIndexOf('@')) return false;
    const domain = v.slice(at + 1);
    const dot = domain.lastIndexOf('.');
    return dot > 0 && domain.length - dot > 2 && !domain.includes('..');
}

const isDigit = (c: string): boolean => c >= '0' && c <= '9';
const isUpper = (c: string): boolean => c >= 'A' && c <= 'Z';

/** An IBAN: two letters, two check digits, 11 to 30 letters or digits, and the mod-97 check holds. */
function isIban(v: string): boolean {
    const s = v.split(' ').join('').toUpperCase();
    if (s.length < 15 || s.length > 34) return false;
    if (!isUpper(s[0]) || !isUpper(s[1]) || !isDigit(s[2]) || !isDigit(s[3])) return false;
    if (![...s].every((c) => isDigit(c) || isUpper(c))) return false;
    let rest = 0;
    for (const c of s.slice(4) + s.slice(0, 4)) {
        const n = isDigit(c) ? c : String(c.charCodeAt(0) - 55);
        for (const d of n) rest = (rest * 10 + Number(d)) % 97;
    }
    return rest === 1;
}

/** A phone number: starts with +, 0 or (, holds only digits and + - . ( ) spaces, 9 to 15 digits. */
function isPhone(v: string): boolean {
    if (!(v.startsWith('+') || v.startsWith('0') || v.startsWith('('))) return false;
    if (![...v].every((c) => isDigit(c) || '+-.() '.includes(c))) return false;
    const digits = [...v].filter(isDigit).length;
    return digits >= 9 && digits <= 15;
}

const CHECKS: ReadonlyArray<[kind: string, test: (v: string) => boolean]> = [
    ['email', isEmail],
    ['financial', isIban],
    ['phone', isPhone],
];

/** The kind most filled values of a column match ('email', 'financial' for an IBAN, 'phone'), or null. */
export function patternKind(values: readonly unknown[]): string | null {
    const filled = values.map(text).filter(Boolean);
    if (!filled.length) return null;
    for (const [kind, test] of CHECKS) {
        if (filled.filter(test).length >= filled.length * SHARE) return kind;
    }
    return null;
}
