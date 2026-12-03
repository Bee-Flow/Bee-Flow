// What the selection layers of the file panel draw over a page: outlines and the floating "Ask for a
// change". Their colours are fixed, not the theme's: they sit on the person's own slides and pages,
// which can be dark, light or busy, so each outline is two-tone (a strong line with a white halo) and
// the button carries its own solid background, border and shadow.
import type { CSSProperties } from 'react';
import { Sparkles } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { Box } from '@/api/queries/filePreviews';
import { askPlacement } from './overlayGeometry';

export type OutlineKind = 'hover' | 'selected' | 'flash' | 'quote';

const LOOKS: Readonly<Record<OutlineKind, string>> = Object.freeze({
    hover: 'border-2 border-dashed border-[#1d4ed8] shadow-[0_0_0_1px_#ffffff,inset_0_0_0_1px_#ffffff]',
    selected: 'border-2 border-[#1d4ed8] shadow-[0_0_0_2px_#ffffff,inset_0_0_0_1px_#ffffff]',
    flash: 'border-2 border-[#15803d] shadow-[0_0_0_2px_#ffffff,inset_0_0_0_1px_#ffffff] motion-safe:animate-pulse',
    quote: 'border-2 border-[#1d4ed8] bg-[#1d4ed8]/15 shadow-[0_0_0_1px_#ffffff]',
});

const pct = (v: number) => `${(v * 100).toFixed(3)}%`;
/** A box of the page (fractions) as a position over the page: the data decides, not the design. */
export const boxStyle = (b: Box): CSSProperties => ({ left: pct(b[0]), top: pct(b[1]), width: pct(b[2]), height: pct(b[3]) });

export function Outline({ box, kind, refName }: { box: Box; kind: OutlineKind; refName?: string }) {
    return (
        <div aria-hidden="true" className={`pointer-events-none absolute rounded-[2px] ${LOOKS[kind]}`}
            style={boxStyle(box)} data-outline={kind} data-ref={refName} />
    );
}

/**
 * The keyboard focus on a slide or page: a two-tone ring drawn inside it (an outer ring is cut off by the scrolling box
 * when the page sits at its top), and room above it when focusing scrolls it in.
 */
export const PAGE_FOCUS_RING = 'outline-none scroll-m-6 focus-visible:shadow-[inset_0_0_0_3px_#1d4ed8,inset_0_0_0_5px_#ffffff]';

/** "Ask about this": its own solid colours, readable on any page behind it. */
export const ASK_BUTTON_CLASS = 'pointer-events-auto absolute z-10 inline-flex w-max select-none items-center gap-1 whitespace-nowrap rounded-full border border-[#111827]/25 bg-[#ffffff] px-2.5 py-1 text-xs font-medium text-[#111827] shadow-[0_2px_8px_rgba(0,0,0,0.35)] hover:bg-[#f3f4f6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1d4ed8]';

/** Marks "Ask about this" on a page, so the layer under it outlines nothing while the pointer is on it. */
export const ASK_BUTTON_ATTR = 'data-ask-button';

/** The button's size in CSS px, for placing it outside what is selected. */
const ASK_PX = { w: 150, h: 28 };

interface AskButtonProps {
    /** The selected boxes on this page (fractions of the page). */
    selected: readonly Box[];
    /** The page as drawn, in CSS px. */
    page: { w: number; h: number };
    onAsk: () => void;
    /** What else on the page it should not cover (the lines of text), fractions of the page. */
    avoid?: readonly Box[];
}

/** "Ask about this", outside the selection: above it, else below it, else at the top of the page. */
export function AskButton({ selected, page, onAsk, avoid }: AskButtonProps) {
    const { t } = useTranslation();
    const size = { w: Math.min(1, ASK_PX.w / Math.max(1, page.w)), h: Math.min(1, ASK_PX.h / Math.max(1, page.h)) };
    const at = askPlacement(selected, size, undefined, avoid);
    if (!at) return null;
    const position: CSSProperties = { left: pct(at.x), top: pct(at.y) };
    return (
        <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onPointerUp={(e) => e.stopPropagation()}
            onClick={onAsk}
            className={ASK_BUTTON_CLASS}
            style={position}
            data-testid="ask-for-change"
            data-ask-button=""
            data-place={at.where}
        >
            <Sparkles className="h-3 w-3" aria-hidden="true" />
            {t('chat_file_panel.ask_about', 'Ask about this')}
        </button>
    );
}
