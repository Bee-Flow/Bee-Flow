/**
 * Figures in a drafted answer that the mail it answers does not contain: amounts, percentages, dates, numbers.
 *
 * A run a mail started is told not to make figures up (./mailTriggerRun.mts FACTS_RULE). This is the check after the
 * fact: the draft is still saved (a person reads it before it goes anywhere), but the figures that are not in the mail
 * or the earlier messages of its conversation are named, to the run (so it can say where they come from or take them
 * out) and to the person (the notification and the drafts overview say "check these").
 *
 * A figure the run found in a knowledge base or another source is named too: this check cannot see those sources.
 * It says "not in the mail", never "wrong".
 */

/** A number as people write it: 1.250,00 · 1,250.00 · 12-03-2026 · 15% · 3 (one digit is too common to report). */
const FIGURE = /\d+(?:[.,\-/:]\d+)*/g;

/** How many figures a draft reports at most. */
export const MAX_UNVERIFIED = 10;

/**
 * The canonical form of a figure: its digits, without a zero decimal part. So "1.250,00", "1,250.00" and "1250" are
 * the same figure, and "12-03-2026" stays a date (its separators split it into 12, 03 and 2026 below as well).
 */
export function canonical(figure: string): string {
    const zeroDecimals = /[.,]0{1,2}$/.test(figure);
    const digits = (zeroDecimals ? figure.replace(/[.,]0{1,2}$/, '') : figure).replace(/\D/g, '');
    return digits.replace(/^0+(?=\d)/, '');
}

/** The figures of a text: each one whole, and every part of one written with separators (12-03-2026 → 12, 3, 2026). */
export function figuresOf(text: string): Set<string> {
    const out = new Set<string>();
    for (const m of String(text || '').matchAll(FIGURE)) {
        out.add(canonical(m[0]));
        for (const part of m[0].split(/[.,\-/:]/)) if (part) out.add(canonical(part));
    }
    out.delete('');
    return out;
}

/**
 * The figures of `draft` (as written there) that `known` does not have, in the order they appear, at most
 * MAX_UNVERIFIED. A single digit is left out: "1 vraag", "2 bijlagen" say nothing worth checking.
 */
export function unverifiedFigures(draft: string, known: ReadonlySet<string>): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const m of String(draft || '').matchAll(FIGURE)) {
        const written = m[0];
        const whole = canonical(written);
        if (whole.length < 2 || seen.has(whole)) continue;
        seen.add(whole);
        if (known.has(whole)) continue;
        // A date or a range whose every part is in the mail counts as known (12-03 in a mail that says 12 March 2026 does not).
        const parts = written.split(/[.,\-/:]/).filter(Boolean).map(canonical);
        if (parts.length > 1 && /[-/]/.test(written) && parts.every((p) => known.has(p))) continue;
        out.push(written);
        if (out.length >= MAX_UNVERIFIED) break;
    }
    return out;
}

/** The sentence the draft tool adds to its answer for the run when figures are not in the mail. */
export function unverifiedNote(figures: string[]): string {
    return `Check: ${figures.join(', ')} ${figures.length === 1 ? 'is' : 'are'} not in the email or its conversation. `
        + 'Keep a figure only when it comes from a source you looked up in this run; otherwise take it out or say it will be confirmed.';
}
