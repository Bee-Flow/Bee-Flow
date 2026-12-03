// A picture on the right, in the frame of the file panel (PanelFrame, also around a document's preview): the same bar (its name, the versions when it has more than
// one, download, close), the page's own toolbar under it ("Ask Bee"), and the picture fitted into the room left,
// zoomed with "+" and "−", a double click, or two fingers on a touch screen (usePinchZoom, as the pages of a file).
import { useCallback, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import useTranslation from '@/hooks/useTranslation';
import type { SideFileState } from '@/AgentHub/useSideFileState';
import { useElementSize } from '@/components/shared/pdf/useElementSize';
import type { FileKind } from '@/components/files/fileParts';
import FileVersionBar from './FileVersionBar';
import PageZoomButtons from './PageZoomButtons';
import usePanelFocus from './usePanelFocus';
import usePinchZoom, { MAX_ZOOM, MIN_ZOOM } from './usePinchZoom';

export interface PicturePanelProps {
    state: SideFileState;
    name: string;
    /** The version numbers, oldest first (one for a picture without versions). */
    versions: number[];
    /** The version on screen (null: the newest). */
    shown: number | null;
    /** Where the picture on screen is read from (also its download). */
    src: string;
    toolbar?: ReactNode;
    fullScreen?: boolean;
}

/** The picture, as big as fits at zoom 1; wider than the room once zoomed, scrolled to see the rest. */
function Picture({ src, name }: { src: string; name: string }) {
    const { t } = useTranslation();
    const [size, measure] = useElementSize();
    const [root, setRoot] = useState<HTMLDivElement | null>(null);
    const [content, setContent] = useState<HTMLDivElement | null>(null);
    const ref = useCallback((el: HTMLDivElement | null) => { setRoot(el); measure(el); }, [measure]);
    const { zoom, zoomStep } = usePinchZoom(root, content, src, { mouseDoubleClick: true });
    const zoomed = zoom > MIN_ZOOM + 0.01;
    // Zoomed, the picture is drawn wider than the room (the padding of the box left out); at 1 it fits by its classes.
    const img = useRef<HTMLImageElement>(null);
    useLayoutEffect(() => {
        const el = img.current;
        if (!el) return;
        el.style.width = zoomed && size.w > 0 ? `${Math.round((size.w - 32) * zoom)}px` : '';
        el.style.maxWidth = zoomed ? 'none' : '';
    }, [zoomed, zoom, size.w]);
    return (
        <div className="relative flex min-h-0 flex-1 flex-col">
            <div ref={ref} role="region" aria-label={t('chat_file_panel.picture_label', 'Picture {name}', { name })} data-testid="picture-panel-view"
                className={`relative flex-1 ${zoomed ? 'overflow-auto' : 'overflow-hidden'} [touch-action:pan-x_pan-y] bg-[var(--bg-secondary)] p-4 outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ui-focus)]`}>
                <div ref={setContent} className={zoomed ? 'w-max' : 'flex h-full w-full items-center justify-center'}>
                    <img ref={img} src={src} alt={name} draggable={false} className={zoomed ? 'block' : 'max-h-full max-w-full object-contain'} />
                </div>
            </div>
            <PageZoomButtons zoom={zoom} min={MIN_ZOOM} max={MAX_ZOOM} onStep={zoomStep} />
        </div>
    );
}

/** The file panel's frame around anything shown on the right: the bar, the page's toolbar, then what it shows. */
export function PanelFrame({ state, name, versions, shown, downloadUrl = null, onDownload = null, toolbar, fullScreen = false, kind, children }: {
    state: SideFileState; name: string; versions: number[]; shown: number | null; downloadUrl?: string | null; onDownload?: (() => void) | null;
    toolbar?: ReactNode; fullScreen?: boolean; kind?: FileKind; children: ReactNode;
}) {
    const { t } = useTranslation();
    const focus = usePanelFocus(state);
    const ids = useId();
    const latest = versions[versions.length - 1] ?? null;
    if (!state.file) return null;
    const frame = fullScreen ? 'fixed inset-0 z-50' : 'h-full';
    return (
        <section className={`${frame} flex min-w-0 flex-col bg-[var(--bg-primary)] outline-none`} tabIndex={-1}
            aria-label={t('chat_file_viewer.panel_label', 'File preview')} data-testid="side-file-panel">
            <FileVersionBar name={name} kind={kind} versions={versions} shown={shown ?? latest} stepping={versions.length > 1}
                onStep={(v) => state.showVersion(v === latest ? null : v)} downloadUrl={downloadUrl} onDownload={onDownload} onClose={focus.close} onBack={focus.back}
                headingRef={focus.headingRef} headingId={`${ids}-name`} />
            {toolbar}
            {children}
        </section>
    );
}

export default function PicturePanel({ state, name, versions, shown, src, toolbar, fullScreen = false }: PicturePanelProps) {
    return (
        <PanelFrame state={state} name={name} versions={versions} shown={shown} downloadUrl={src} toolbar={toolbar} fullScreen={fullScreen}>
            <Picture src={src} name={name} />
        </PanelFrame>
    );
}
