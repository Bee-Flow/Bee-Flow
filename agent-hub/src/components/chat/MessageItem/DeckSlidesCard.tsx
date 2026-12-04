import { MiddleName } from '@/components/files/fileParts';
import { useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Presentation } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import useNearScreen from '@/hooks/useNearScreen';
import { cardOpener, FileActions, FileCardRow, FileMetaLine, fileMeta, type GeneratedFile } from './FileCard';
import { useDeckSlides, type LoadDeckHtml } from './deckSlides';
import SlideStage from './SlideStage';
import { useReached, useSlideKeys } from './useCardSteps';

/**
 * The card of a deck the chat built, with its slides: the slide on top (16:9), previous/next and "3 / 10" over
 * it, the name, the slide count and the actions under it. The slides come from the deck's copy in Documents
 * (deckSlides.ts), asked for only once the card comes near the screen or someone reaches for it (focus, pointer).
 * With the focus anywhere in the card the arrow keys step through the slides. The slide is a button that does what
 * the card's Open does; the arrows and the counter sit over it as siblings, so they only step. A deck whose slides
 * cannot be read is the plain file card, without a word.
 */
interface DeckSlidesCardProps {
    file: GeneratedFile;
    loadHtml?: LoadDeckHtml;
    /** The newest version of the file in the whole chat: an older one without slides is its quiet line. */
    newest?: number | null;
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
                    <div className="text-sm font-medium" title={file.name}><MiddleName name={file.name || t('chat.files.file', 'File')} /></div>
                    <FileMetaLine file={file} meta={meta} />
                </div>
                <FileActions file={file} />
            </div>
        </div>
    );
}

export default function DeckSlidesCard({ file, loadHtml, newest = null }: DeckSlidesCardProps) {
    const { t } = useTranslation();
    const ref = useRef<HTMLDivElement | null>(null);
    const near = useNearScreen(ref);
    const reached = useReached(ref);
    const [index, setIndex] = useState(0);
    const slides = useDeckSlides(file.documentId || '', !!file.documentId && (near || reached), loadHtml);
    const count = slides.state === 'ready' ? slides.count : 0;
    const step = (to: number) => setIndex(Math.max(0, Math.min(count - 1, to)));
    useSlideKeys(ref, count > 0, index, count, step);
    if (!file.documentId || slides.state === 'unavailable') return <FileCardRow file={file} newest={newest} />;
    const name = file.name || t('chat.files.file', 'File');
    const opener = cardOpener(file);
    const slide = slides.state === 'ready' ? (
        <>
            <button type="button" onClick={opener?.open} disabled={!opener} className="absolute inset-0 cursor-pointer disabled:cursor-default"
                aria-label={t('chat_file_viewer.open_label', 'Open {name} beside the chat', { name: opener?.beside || name })} data-testid="deck-card-preview">
                <SlideStage html={slides.html} count={count} index={index} title={name} />
            </button>
            <SlideControls index={index} count={count} onStep={step} t={t} />
        </>
    ) : <div data-testid="deck-skeleton" className="absolute inset-0 animate-pulse bg-[var(--bg-secondary)] motion-reduce:animate-none" />;
    return (
        <div ref={ref}>
            <DeckCardShell file={file} slide={slide} t={t} />
        </div>
    );
}
