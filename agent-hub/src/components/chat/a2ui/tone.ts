/**
 * A tone (Badge, Callout) is a text colour and at most a thin outline in it: never a coloured fill, so a card full of
 * badges stays calm. The colours are the theme's status tokens, which hold their contrast in light and dark.
 */

export type A2uiTone = 'neutral' | 'positive' | 'negative' | 'warning' | 'info';

const TONE_TEXT: Readonly<Record<A2uiTone, string>> = Object.freeze({
    neutral: 'text-[var(--ui-text-muted)]',
    positive: 'text-[var(--ui-success)]',
    negative: 'text-[var(--ui-danger)]',
    warning: 'text-[var(--ui-warning)]',
    info: 'text-[var(--ui-info)]',
});

export function toneOf(value: unknown): A2uiTone {
    return typeof value === 'string' && Object.hasOwn(TONE_TEXT, value) ? (value as A2uiTone) : 'neutral';
}

/** The text colour class of a tone. */
export function toneText(tone: A2uiTone): string {
    return TONE_TEXT[tone];
}

/** A hairline outline in the tone's own colour, faded so it frames rather than shouts. */
export const TONE_OUTLINE = 'border border-[color-mix(in_srgb,currentColor_32%,transparent)]';
