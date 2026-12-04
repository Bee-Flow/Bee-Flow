// A real file's miniature on a card in the grid (a library file or a chat's): a Word file, a presentation or a PDF its
// first page, drawn here from the PDF the file panel shows (asked ahead of need, api/queries/fileTiles); a workbook
// its first rows, as a Bee Flow sheet's card shows them; a picture itself. Asked only once the card comes near the
// screen, kept for the session. The type's glyph stands in until then, and stays when there is no picture (no
// converter, a file it cannot read): the card keeps its size throughout.
import { useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { TILE_COLUMNS, tilePdf, tileRows } from '@/api/queries/fileTiles';
import { getLibraryFile } from '@/api/libraryFilesApi';
import { FileKindMark, type FileKind } from '@/components/files/fileParts';
import { openPdf } from '@/components/shared/pdf/pdfEngine';
import useNearScreen from '@/hooks/useNearScreen';
import { Drawn } from '../library/DocThumbnail';
import { columnName } from '../spreadsheet/sheetEngine';

/** How wide (CSS px) the first page is drawn: a card's width, sharp on a high-density screen. */
const PAGE_WIDTH = 320;
const PAGE_DPR = 2;

type TileData = { kind: 'page'; src: string } | { kind: 'sheet'; rows: string[][] } | { kind: 'none' };

/** The first page of a PDF as a picture, or null when it cannot be drawn. */
async function firstPage(pdf: Blob): Promise<string | null> {
    const doc = await openPdf(await pdf.arrayBuffer());
    try {
        const page = await doc.getPage(1);
        const canvas = document.createElement('canvas');
        await page.render(canvas, { cssWidth: PAGE_WIDTH, dpr: PAGE_DPR }).promise;
        return canvas.toDataURL('image/jpeg', 0.85);
    } finally {
        doc.destroy();
    }
}

/** Where the newest version of a library file is stored (asked only for a card near the screen). */
async function newestStored(libraryId: string): Promise<string | null> {
    const view = await getLibraryFile(libraryId);
    const newest = [...view.versions].sort((a, b) => b.version - a.version)[0];
    return newest ? newest.storageKey : null;
}

async function loadTile(source: { fileKey: string | null; libraryId: string | null }, sheet: boolean, signal: AbortSignal): Promise<TileData> {
    const stored = source.fileKey ?? (source.libraryId ? await newestStored(source.libraryId) : null);
    if (!stored) return { kind: 'none' };
    if (sheet) {
        const rows = await tileRows(stored, signal);
        return rows ? { kind: 'sheet', rows } : { kind: 'none' };
    }
    const pdf = await tilePdf(stored, signal);
    const src = pdf ? await firstPage(pdf).catch(() => null) : null;
    return src ? { kind: 'page', src } : { kind: 'none' };
}

const COLUMNS = Array.from({ length: TILE_COLUMNS }, (_, c) => columnName(c));

/** What the miniature shows: a sheet's first rows, a deck's first slide as the landscape slide it is, a page on a sheet. */
export function TileShown({ data, name, kind }: { data: TileData | undefined; name: string; kind: FileKind }) {
    if (data?.kind === 'page' && kind === 'presentation') {
        return (
            <span className="absolute inset-x-[8%] top-1/2 -translate-y-1/2 overflow-hidden rounded-[4px] bg-white shadow-[0_1px_3px_rgba(27,26,23,.16)]" data-testid="file-tile-slide">
                <img src={data.src} alt="" className="block w-full" />
            </span>
        );
    }
    if (data?.kind === 'sheet') {
        return <span data-testid="file-tile-sheet"><Drawn thumb={{ kind: 'sheet', columns: COLUMNS, rows: data.rows }} title={name} /></span>;
    }
    if (data?.kind === 'page') {
        return (
            <span className="thumb-sheet absolute inset-x-[11%] top-4 bottom-0 overflow-hidden rounded-t-[4px] bg-white shadow-[0_1px_3px_rgba(27,26,23,.16)]" data-testid="file-tile-page">
                <img src={data.src} alt="" className="block w-full" />
            </span>
        );
    }
    return null;
}

export interface FileTileProps {
    name: string;
    kind: FileKind;
    /** The stored file the miniature is made of (a chat file's newest version). */
    fileKey?: string | null;
    /** A library file: its newest version is looked up once the card is near the screen. */
    libraryId?: string | null;
    /** The library file's newest version as the list knows it: a new one (added, restored) is drawn anew. */
    version?: number | string | null;
    /** A picture: shown itself, from here. */
    pictureSrc?: string | null;
}

/** What a miniature is kept under: the stored file, or the library file at the version the list knows. */
const tileOf = (fileKey: string | null, libraryId: string | null, version: FileTileProps['version']) => (fileKey ? [fileKey] : [libraryId ?? '', version ?? null]);

export default function FileTile({ name, kind, fileKey = null, libraryId = null, version, pictureSrc = null }: FileTileProps) {
    const ref = useRef<HTMLSpanElement | null>(null);
    const near = useNearScreen(ref);
    const sheet = kind === 'spreadsheet';
    const tile = useQuery({
        queryKey: ['documents', 'file-tile', ...tileOf(fileKey, libraryId, version), sheet],
        queryFn: ({ signal }) => loadTile({ fileKey, libraryId }, sheet, signal),
        enabled: near && !!(fileKey || libraryId) && !pictureSrc,
        staleTime: Infinity,
        gcTime: Infinity,
        retry: false,
        refetchOnWindowFocus: false,
    });
    const drawn = !!pictureSrc || (tile.data && tile.data.kind !== 'none');
    return (
        <span ref={ref} aria-hidden="true" className="relative block aspect-[4/3] w-full overflow-hidden bg-[var(--ui-bg-subtle)]">
            {pictureSrc && near && <img src={pictureSrc} alt="" className="absolute inset-0 h-full w-full object-contain p-3" data-testid="file-tile-picture" />}
            <TileShown data={tile.data} name={name} kind={kind} />
            {!drawn && (
                <span className={`absolute inset-0 flex items-center justify-center ${tile.isFetching ? 'animate-pulse' : ''}`} data-testid="file-tile-glyph">
                    <FileKindMark kind={kind} inked />
                </span>
            )}
        </span>
    );
}
