/** Join class names, skipping the empty ones (false, null, undefined, ''). */
export function cx(...parts: Array<string | false | null | undefined>): string {
    return parts.filter(Boolean).join(' ');
}

/** The keyboard focus ring every control in src/ui/ draws (the token's colour and width, 2 px off the edge). */
export const FOCUS_RING = 'focus-visible:outline-[length:var(--ui-focus-width)] focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-[color:var(--ui-focus)]';

/** The same ring drawn just inside the control: for controls at the edge of a box that cuts off what lies outside it. */
export const FOCUS_RING_INSET = 'focus-visible:outline-[length:var(--ui-focus-width)] focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-[color:var(--ui-focus)]';

/** Interface text: 14 on 20. */
export const TEXT_MD = 'text-[length:var(--ui-text-md)] leading-[var(--ui-leading-md)]';

/** Small text: 13 on 18. */
export const TEXT_SM = 'text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)]';

/** The smallest text there is: 12 on 16. */
export const TEXT_XS = 'text-[length:var(--ui-text-xs)] leading-[var(--ui-leading-xs)]';

/**
 * The column a page's header, tabs, toolbar and content share (GUI review
 * R20): the same left edge and the same width, at any screen size. The width
 * is the page template's --ui-page-width (960 for a list, none for a board or
 * an editor: the full width), so a header outside a template keeps the full
 * width it always had.
 */
export const PAGE_COLUMN = 'mx-auto w-full max-w-[var(--ui-page-width,none)] px-4 md:px-8';
