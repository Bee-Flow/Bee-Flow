// The pages of the file panel, one under the other, each with its selection layer. The PDF is drawn
// by the shared pdf.js pages (components/shared/pdf); a page's height comes from the hit map's
// aspect when there is one (no jump when it is drawn), else from the page itself.
import { useCallback, useState, type ReactNode } from 'react';
import useTranslation from '@/hooks/useTranslation';
import ViewerPage from '@/components/shared/pdf/ViewerPage';
import { useElementSize } from '@/components/shared/pdf/useElementSize';
import { usePdfDocument, type OpenPdf } from '@/components/shared/pdf/usePdfDocument';
import FilePageOverlay from './FilePageOverlay';
import { pageOf, type HitMap, type SelectedItem } from './fileSelection';

/** Height / width of a page before it says (a 16:9 slide). */
const DEFAULT_ASPECT = 0.5625;
const GUTTER = 48;

interface FilePagesProps {
    blob: Blob;
    openPdf?: OpenPdf;
    map: HitMap | null;
    selectable: boolean;
    selected: readonly SelectedItem[];
    flash: readonly string[];
    onSelect: (items: SelectedItem[]) => void;
    onAsk: () => void;
    /** The floating "Ask for a change" (the phone viewer has its own bar instead). */
    floatingAsk: boolean;
    /** Shown instead when the PDF cannot be opened. */
    failedView: ReactNode;
}

export default function FilePages({ blob, openPdf, map, selectable, selected, flash, onSelect, onAsk, floatingAsk, failedView }: FilePagesProps) {
    const { t } = useTranslation();
    const doc = usePdfDocument(blob, openPdf);
    const [size, measure] = useElementSize();
    const [root, setRoot] = useState<HTMLDivElement | null>(null);
    const [aspects, setAspects] = useState<Record<number, number>>({});
    const onAspect = useCallback((n: number, aspect: number) => {
        setAspects((prev) => (prev[n] === aspect ? prev : { ...prev, [n]: aspect }));
    }, []);
    const ref = useCallback((el: HTMLDivElement | null) => { setRoot(el); measure(el); }, [measure]);

    if (doc.status === 'error') return <>{failedView}</>;
    const width = Math.max(0, size.w - GUTTER);
    const count = doc.doc?.numPages ?? 0;
    const lastSlide = selected.length ? (selected[selected.length - 1] as SelectedItem).slide : 0;
    return (
        <div ref={ref} className="flex-1 overflow-y-auto overflow-x-hidden px-6 py-5 custom-scrollbar bg-[var(--bg-secondary)]" data-testid="file-pages">
            {doc.doc && width > 0 && Array.from({ length: count }, (_, i) => i + 1).map((n) => {
                const page = pageOf(map, n);
                const aspect = page ? 1 / page.aspect : aspects[n] ?? DEFAULT_ASPECT;
                return (
                    <div key={n} className="mb-5">
                        <ViewerPage
                            doc={doc.doc as NonNullable<typeof doc.doc>}
                            pageNumber={n}
                            width={width}
                            height={Math.round(width * aspect)}
                            rotation={0}
                            textLayer={false}
                            root={root}
                            onAspect={onAspect}
                            onError={() => { /* one page that does not draw leaves the others */ }}
                            overlay={(
                                <FilePageOverlay
                                    page={page}
                                    selectable={selectable}
                                    selected={selected}
                                    flash={flash}
                                    onSelect={onSelect}
                                    askHere={floatingAsk && !!page && page.slide === lastSlide}
                                    onAsk={onAsk}
                                />
                            )}
                        />
                        <div className="mt-1 text-right text-[11px] text-[var(--text-tertiary)]">
                            {t('chat_file_viewer.page_of', '{page} / {count}', { page: n, count })}
                        </div>
                    </div>
                );
            })}
        </div>
    );
}
