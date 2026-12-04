import type React from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_MD } from './cx';

/** The id of the app's one <main>: the content column next to the sidebar (AgentHub). */
export const MAIN_ID = 'main';
/** A chat's message box. */
const MESSAGE_BOX = '[data-testid="chat-message-input"]';
/** Frames a new page is waited for (about a second): it may load before it draws its heading. */
const PAGE_FRAMES = 60;

/**
 * After a page was chosen with the keyboard in the menu: the focus goes to the new page's heading (its <h1> in the
 * <main>), so the next Tab is on the page, not in the menu. A page without a heading gets the <main>; somebody who
 * moved the focus meanwhile keeps it.
 */
export function focusPageHeading(frames = PAGE_FRAMES): void {
    if (typeof document === 'undefined') return;
    const from = document.activeElement;
    const before = document.getElementById(MAIN_ID)?.querySelector('h1') ?? null;
    const attempt = (left: number) => requestAnimationFrame(() => {
        if (document.activeElement !== from && document.activeElement !== document.body) return;
        const main = document.getElementById(MAIN_ID);
        const heading = main?.querySelector<HTMLHeadingElement>('h1') ?? null;
        const fresh = heading && heading !== before ? heading : null;
        const target = fresh ?? (left <= 1 ? heading ?? main : null);
        if (target) {
            if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
            target.focus({ preventScroll: true });
            return;
        }
        if (left > 1) attempt(left - 1);
    });
    attempt(frames);
}

/**
 * "Skip to content": the first stop of the Tab key on every page, hidden
 * until it has the focus. Without it a keyboard user tabs past the bell, New
 * chat, Search, six places and the recent chats before reaching the page.
 *
 * It moves the focus to the <main> itself rather than following its #main
 * address: the router owns the address bar, and a hash there is not a page.
 * In a chat it lands in the message box, where the person goes to type.
 */
export function SkipLink() {
    const { t } = useTranslation();
    const skip = (e: React.MouseEvent<HTMLAnchorElement>) => {
        const main = document.getElementById(MAIN_ID);
        if (!main) return;
        e.preventDefault();
        const box = main.querySelector<HTMLTextAreaElement>(`${MESSAGE_BOX}:not(:disabled)`);
        (box ?? main).focus();
    };
    return (
        <a
            href={`#${MAIN_ID}`}
            onClick={skip}
            className={cx(
                'sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[100] focus:inline-flex focus:items-center',
                'focus:h-[var(--ui-height-control)] focus:rounded-[var(--ui-radius-md)] focus:px-3',
                'focus:bg-[var(--ui-bg-surface)] focus:text-[var(--ui-text)] focus:shadow-[var(--ui-shadow-float)]',
                FOCUS_RING, TEXT_MD,
            )}
            data-testid="skip-to-content"
        >
            {t('page_shell.skip_to_content', 'Skip to content')}
        </a>
    );
}
