import type React from 'react';
import { ChevronRight } from 'lucide-react';
import { cx, FOCUS_RING } from './cx';

/**
 * Summary: the heading of a `<details>` fold, drawn with the app's chevron instead of the browser's triangle (member
 * round 2026-12-04: "Start from an example" and "Apps and model" showed the native marker, unlike every other fold).
 * The chevron points right and turns down while its fold is open. The `<details>` element stays, so the browser keeps
 * the keyboard, find-in-page and the open state.
 */
export const SUMMARY = cx('flex w-fit cursor-pointer list-none items-center gap-1 rounded-[var(--ui-radius-sm)] [&::-webkit-details-marker]:hidden', FOCUS_RING);

export function Summary({ children, className }: { children: React.ReactNode; className?: string }) {
    return (
        <summary className={cx(SUMMARY, className)} data-summary="">
            <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-[var(--ui-text-subtle)] transition-transform [[open]>summary>&]:rotate-90" />
            {children}
        </summary>
    );
}
