import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { ChevronLeft, ChevronRight, Presentation, X } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import useNearScreen from '@/hooks/useNearScreen';
import Modal from '../../shared/Modal';
import { FileActions, FileCardRow, fileMeta, type GeneratedFile } from './FileCard';
import { useDeckSlides, type LoadDeckHtml } from './deckSlides';
import SlideStage from './SlideStage';

/**
 * The card of a deck the chat built, with its slides: the slide on top (16:9), previous/next and "3 / 10" over
 * it, the name, the slide count and the actions under it. The slides come from the deck's copy in Documents
 * (deckSlides.ts), asked for only once the card comes near the screen or someone reaches for it (focus, pointer).
 * With the focus anywhere in the card the arrow keys step through the slides. A click on the slide shows it
 * larger. A deck whose slides cannot be read is the plain file card, without a word.
 */
interface DeckSlidesCardProps {
    file: GeneratedFile;
    loadHtml?: LoadDeckHtml;
}

const ARROW = 'flex size-8 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-sm transition hover:bg-black/75 disabled:opacity-0 focus-visible:outline-2 focus-visible:outline-white';

/** Previous, next and the counter over a slide. */
function SlideControls({ index, count, onStep, t }: { index: number; count: number; onStep: (to: number) => void; t: TranslateFn }) {
    if (count < 2) return null;
    return (
        <>
            <button type="button" onClick={() => onStep(index - 1)} disabled={index === 0} aria-label={t('chat_gallery.previous_slide', 'Previous slide')}
                className={`${ARROW} absolute left-2 top-1/2 -translate-y-1/2`}>
                <ChevronLeft size={16} aria-hidden="true" />
            </button>
            <button type="button" onClick={() => onStep(index + 1)} disabled={index === count - 1} aria-label={t('chat_gallery.next_slide', 'Next slide')}
                className={`${ARROW} absolute right-2 top-1/2 -translate-y-1/2`}>
                <ChevronRight size={16} aria-hidden="true" />
            </button>
            <span className="absolute bottom-2 right-2 rounded-md bg-black/55 px-1.5 py-0.5 text-[11px] tabular-nums text-white" aria-live="polite">
                {`${index + 1} / ${count}`}
            </span>
        </>
    );
}

/** Where a key takes the slides: the arrows one slide, Home and End to either end; null for any other key. */
function slideFor(pressed: string, index: number, count: number): number | null {
    const keys: Record<string, number> = { ArrowRight: index + 1, ArrowDown: index + 1, ArrowLeft: index - 1, ArrowUp: index - 1, Home: 0, End: count - 1 };
    return Object.hasOwn(keys, pressed) ? keys[pressed] : null;
}

/** Keys pressed with the focus anywhere inside `target` (the whole document when null) step through the slides. */
function useSlideKeys(target: RefObject<HTMLElement | null> | null, active: boolean, index: number, count: number, onStep: (to: number) => void): void {
    useEffect(() => {
        const el: HTMLElement | Document | null = target ? target.current : document;
        if (!el || !active) return undefined;
        const onKey = (event: Event) => {
            const to = slideFor((event as KeyboardEvent).key, index, count);
            if (to === null) return;
            event.preventDefault();
            onStep(to);
        };
        el.addEventListener('keydown', onKey);
        return () => el.removeEventListener('keydown', onKey);
    });
}

/** Someone reaching for the card (the focus or the pointer comes into it) asks for its slides. */
function useReached(ref: RefObject<HTMLElement | null>): boolean {
    const [reached, setReached] = useState(false);
    useEffect(() => {
        const el = ref.current;
        if (!el || reached) return undefined;
        const reach = () => setReached(true);
        el.addEventListener('focusin', reach);
        el.addEventListener('pointerenter', reach);
        return () => { el.removeEventListener('focusin', reach); el.removeEventListener('pointerenter', reach); };
    }, [ref, reached]);
    return reached;
}

/** One slide large, with the same arrows; Escape and the scrim close it. */
function DeckZoom({ name, html, count, index, onStep, onClose, t }: {
    name: string; html: string; count: number; index: number; onStep: (to: number) => void; onClose: () => void; t: TranslateFn;
}) {
    useSlideKeys(null, true, index, count, onStep);
    return (
        <Modal open onClose={onClose} variant="bare" size="auto" zIndex={9999} label={name} className="w-[min(92vw,1200px)]">
            <div className="flex flex-col gap-2">
                <div className="flex items-center gap-2 text-white">
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{name}</span>
                    <button type="button" onClick={onClose} aria-label={t('chat_gallery.close_slides', 'Close')}
                        className="flex size-8 items-center justify-center rounded-lg bg-black/60 hover:bg-black/80">
                        <X size={16} aria-hidden="true" />
                    </button>
                </div>
                <div className="relative aspect-[297/167] w-full overflow-hidden rounded-xl bg-white shadow-2xl">
                    <SlideStage html={html} count={count} index={index} title={name} />
                    <SlideControls index={index} count={count} onStep={onStep} t={t} />
                </div>
            </div>
        </Modal>
    );
}

/** The card's frame: the slide area on top, the name, the line under it and the actions below. */
function DeckCardShell({ file, slide, t }: { file: GeneratedFile; slide: ReactNode; t: TranslateFn }) {
    const meta = fileMeta(file, t);
    return (
        <div role="group" aria-label={file.name} data-testid="deck-card"
            className="max-w-md overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-tertiary)]">
            <div className="relative aspect-[297/167] w-full overflow-hidden bg-[var(--bg-secondary)]">{slide}</div>
            <div className="flex items-center gap-3 px-3 py-2.5">
                <Presentation size={18} aria-hidden="true" className="shrink-0 text-[var(--text-secondary)]" />
                <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium" title={file.name}>{file.name || t('chat.files.file', 'File')}</div>
                    {meta && <div className="truncate text-[11px] text-[var(--text-secondary)]">{meta}</div>}
                </div>
                <FileActions file={file} />
            </div>
        </div>
    );
}

export default function DeckSlidesCard({ file, loadHtml }: DeckSlidesCardProps) {
    const { t } = useTranslation();
    const ref = useRef<HTMLDivElement | null>(null);
    const near = useNearScreen(ref);
    const reached = useReached(ref);
    const [index, setIndex] = useState(0);
    const [zoom, setZoom] = useState(false);
    const slides = useDeckSlides(file.documentId || '', !!file.documentId && (near || reached), loadHtml);
    const count = slides.state === 'ready' ? slides.count : 0;
    const step = (to: number) => setIndex(Math.max(0, Math.min(count - 1, to)));
    useSlideKeys(ref, count > 0 && !zoom, index, count, step);
    if (!file.documentId || slides.state === 'unavailable') return <FileCardRow file={file} />;
    const name = file.name || t('chat.files.file', 'File');
    const slide = slides.state === 'ready' ? (
        <>
            <button type="button" onClick={() => setZoom(true)} className="absolute inset-0 cursor-zoom-in"
                aria-label={t('chat_gallery.slide_larger', 'Show slide {n} larger', { n: index + 1 })}>
                <SlideStage html={slides.html} count={count} index={index} title={name} />
            </button>
            <SlideControls index={index} count={count} onStep={step} t={t} />
        </>
    ) : <div data-testid="deck-skeleton" className="absolute inset-0 animate-pulse bg-[var(--bg-secondary)] motion-reduce:animate-none" />;
    return (
        <div ref={ref}>
            <DeckCardShell file={file} slide={slide} t={t} />
            {zoom && slides.state === 'ready' && (
                <DeckZoom name={name} html={slides.html} count={count} index={index} onStep={step} onClose={() => setZoom(false)} t={t} />
            )}
        </div>
    );
}
