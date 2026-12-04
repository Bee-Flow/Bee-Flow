import { useRef, type CSSProperties, type ReactNode } from 'react';
import type { PdfDocHandle } from './pdfTypes';
import { usePageCanvas } from './usePageCanvas';
import { usePageText } from './usePageText';
import { usePageVisibility, useSettledWidth } from './usePageVisibility';

// The spans are sized as pdf.js's own stylesheet sizes them (its variables, set by TextLayer per span and by
// pdfEngine.renderText on the layer): the font height times the page's scale, stretched to the drawn text's width.
const SPAN_SIZE = '[&_span]:text-[length:calc(var(--total-scale-factor,1)*var(--min-font-size,1)*var(--font-height,0px))] '
    + '[&_span]:[transform:rotate(var(--rotate,0deg))_scaleX(var(--scale-x,1))_scale(calc(1/var(--min-font-size,1)))]';
const TEXT_LAYER = `absolute inset-0 overflow-hidden leading-none [&_span]:absolute [&_span]:origin-top-left [&_span]:cursor-text [&_span]:whitespace-pre [&_span]:text-transparent [&_br]:hidden ${SPAN_SIZE}`;

interface ViewerPageProps {
    doc: PdfDocHandle;
    pageNumber: number;
    /** CSS width of the page, and the height of its (placeholder) box, both for the turned page. */
    width: number;
    height: number;
    rotation: number;
    textLayer: boolean;
    root: HTMLElement | null;
    onAspect: (pageNumber: number, aspect: number) => void;
    onError: (message: string) => void;
    /**
     * Drawn over the page, in the page's own box (position: absolute; inset: 0 fits it exactly): the
     * selection layer of the file panel beside the chat. Its boxes are fractions of this box.
     */
    overlay?: ReactNode;
}

/**
 * One page of the document viewer. The box has its final size before anything is
 * drawn, so the scroll height never jumps; the canvas (and text layer) exist only
 * while the box is near the viewport, so a 300-page file holds a handful of canvases.
 * A page drawn before comes back from the document's cache at once (usePageCanvas);
 * a new one waits its turn in the document's render queue, the pages in view first.
 * Drawing goes to a detached buffer first and is copied over in one call, so a zoom,
 * resize or rotation shows the old drawing scaled, never an empty page.
 */
export default function ViewerPage({ doc, pageNumber, width, height, rotation, textLayer, root, onAspect, onError, overlay = null }: ViewerPageProps) {
    const boxRef = useRef<HTMLDivElement>(null);
    const { near, inView } = usePageVisibility(boxRef, root);
    const drawWidth = useSettledWidth(width);
    const canvasRef = usePageCanvas({ doc, pageNumber, width: drawWidth, rotation, near, inView, onAspect, onError });
    const textRef = usePageText({ doc, pageNumber, width: drawWidth, rotation, enabled: near && textLayer, inView, onError });

    const boxStyle: CSSProperties = { width: Math.max(1, width), height: Math.max(1, height) };
    return (
        <div
            ref={boxRef}
            className="relative mx-auto shrink-0 bg-white shadow-sm"
            style={boxStyle}
            data-pdf-viewer-page={pageNumber}
        >
            {near ? <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" /> : null}
            {near && textLayer ? <div ref={textRef} className={TEXT_LAYER} data-pdf-text-layer /> : null}
            {overlay}
        </div>
    );
}
