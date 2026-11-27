/** Join class names, skipping the empty ones (false, null, undefined, ''). */
export function cx(...parts: Array<string | false | null | undefined>): string {
    return parts.filter(Boolean).join(' ');
}

/** The keyboard focus ring every control in src/ui/ draws (the token's colour and width, 2 px off the edge). */
export const FOCUS_RING = 'focus-visible:outline-[length:var(--ui-focus-width)] focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-[color:var(--ui-focus)]';

/** Interface text: 14 on 20. */
export const TEXT_MD = 'text-[length:var(--ui-text-md)] leading-[var(--ui-leading-md)]';

/** Small text: 13 on 18. */
export const TEXT_SM = 'text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)]';

/** The smallest text there is: 12 on 16. */
export const TEXT_XS = 'text-[length:var(--ui-text-xs)] leading-[var(--ui-leading-xs)]';
