// "+" and "−" over the pages of a narrow file panel (a phone): zooming without a pinch, also from the keyboard.
import { Minus, Plus } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';

/** The pages box is narrow below this width (CSS px): the zoom buttons show, and a mouse double click zooms. */
export const NARROW_PAGES_PX = 600;

const BUTTON = 'flex h-9 w-9 items-center justify-center text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] aria-disabled:cursor-default aria-disabled:text-[var(--text-tertiary)] aria-disabled:hover:bg-transparent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ui-focus)]';

interface PageZoomButtonsProps {
    zoom: number;
    min: number;
    max: number;
    onStep: (direction: 1 | -1) => void;
}

export default function PageZoomButtons({ zoom, min, max, onStep }: PageZoomButtonsProps) {
    const { t } = useTranslation();
    const atMin = zoom <= min + 0.01;
    const atMax = zoom >= max - 0.01;
    return (
        <div className="absolute bottom-3 right-3 z-10 flex overflow-hidden rounded-full border border-[var(--border-subtle)] bg-[var(--bg-primary)] shadow-[var(--ui-shadow-float)]"
            data-testid="file-pages-zoom">
            <button type="button" className={BUTTON} aria-label={t('chat_file_panel.zoom_out', 'Zoom out')} aria-disabled={atMin || undefined}
                onClick={() => { if (!atMin) onStep(-1); }}>
                <Minus className="h-4 w-4" aria-hidden="true" />
            </button>
            <button type="button" className={`${BUTTON} border-l border-[var(--border-subtle)]`} aria-label={t('chat_file_panel.zoom_in', 'Zoom in')}
                aria-disabled={atMax || undefined} onClick={() => { if (!atMax) onStep(1); }}>
                <Plus className="h-4 w-4" aria-hidden="true" />
            </button>
        </div>
    );
}
