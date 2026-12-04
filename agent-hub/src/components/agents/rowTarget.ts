import { cx, TEXT_MD } from '@/ui/cx';

/**
 * The name of a row in a hand-built list (agents, versions) drawn as ui/ListRow
 * draws one: the real button, stretched over the whole row by an ::after, so
 * the row's own action buttons (z-10) stay separate controls. For rows that
 * need what ListRow has no slot for (an avatar, a date beside the name).
 */
export const ROW_TARGET = cx(
    "block min-w-0 truncate text-left font-medium text-[var(--ui-text)] after:absolute after:inset-0 after:rounded-[var(--ui-radius-md)] after:content-['']",
    'focus-visible:outline-none focus-visible:after:outline-[length:var(--ui-focus-width)] focus-visible:after:outline-solid focus-visible:after:outline-[color:var(--ui-focus)]',
    TEXT_MD,
);

/** The row's actions: hidden until the row is hovered or focused, always shown on a touch screen. */
export const ROW_ACTIONS = 'relative z-10 flex shrink-0 items-center opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:opacity-100';
