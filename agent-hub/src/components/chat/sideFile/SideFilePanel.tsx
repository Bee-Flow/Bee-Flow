// The file panel beside the chat: a person's PDF or Office file in its real layout, one version at
// a time, where they select something and ask the AI to change it. Versions come from the chat's
// own messages (fileVersions.ts), and for a file of Documents from the library as well (libraryLine.ts); the picture, the hit map and a workbook's grid from
// /api/file-previews (api/queries/filePreviews.ts). How a file is shown depends on its kind
// (panelModeOf): a presentation's objects, a Word file's or a PDF's text (and a PDF's areas), a
// workbook's cells. A new version of the file arrives with the refs it changed, which are outlined
// for about two seconds. On a phone it is a full-screen viewer (`fullScreen`). A file still in the composer is
// shown from its own bytes (LocalFilePanel) until the message is sent. The web sources of an answer open in the same
// place (webResults/WebSourcesPanel), and a photo opened from them keeps the way back to them under its bar; so does
// an Investigate run's activity (research/ResearchActivityPanel).
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { libraryFileDownloadUrl, putLibraryFileInChat, restoreLibraryFile } from '@/api/libraryFilesApi';
import { filePreviewKeys, restoreFileVersion, useFileGridWindows, useFileHitMap, useFilePreview, useQuoteParagraphs, useWordParagraphs } from '@/api/queries/filePreviews';
import { useStoredSwitch } from '@/hooks/useStoredSwitch';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import { toast } from '@/components/shared/Toast';
import type { OpenPdf } from '@/components/shared/pdf/usePdfDocument';
import type { SideFileState, SideFileTarget } from '@/AgentHub/useSideFileState';
import { resolveUrl } from '../MessageItem/messageItemHelpers';
import { fileVersionsOf, isPictureName, libraryVersionOfKey, panelModeOf, storageFileUrl, type FileVersion, type PanelMode } from './fileVersions';
import { setShownFile } from './sideFileEvents';
import SideFileView, { Failed, NoPreview, Preparing, type PreviewView } from './SideFileView';
import type { PagesPlace, PagesScroll } from './FilePages';
import SheetPanel from './grid/SheetPanel';
import LocalFilePanel from './LocalFilePanel';
import PicturePanel from './PicturePanel';
import WebSourcesPanel, { BackToSources } from '../webResults/WebSourcesPanel';
import ResearchActivityPanel from '../research/ResearchActivityPanel';
import usePanelFocus from './usePanelFocus';
import useAskInChat from './useAskInChat';
import useChangeFlash, { NO_REFS } from './useChangeFlash';
import type { SelectedItem } from './fileSelection';
import { LibraryLineContext, useLibraryLine } from './libraryLine';


interface SideFilePanelProps {
    state: SideFileState;
    messages: readonly unknown[];
    conversationId: string | null;
    /** The message a restore put in the chat, for the list on screen. */
    onRestored?: (message: Record<string, unknown>) => void;
    fullScreen?: boolean;
    openPdf?: OpenPdf;
    /** Shown outside the chat (Documents): nothing is selected or restored here, and `toolbar` sits under the bar. */
    readOnly?: boolean;
    toolbar?: ReactNode;
    /** A file of the Documents library: where a version downloads from, and (for whoever may change it) its restore. */
    library?: LibraryFileHooks;
}

export interface LibraryFileHooks {
    /** The library file shown (Documents' own panel): the version label lists its versions, as beside the chat. */
    documentId?: string;
    downloadUrl: (version: number) => string;
    restore?: (version: number) => Promise<unknown>;
}

function previewOf(query: ReturnType<typeof useFilePreview>, shown: FileVersion | null): PreviewView {
    if (!shown) return { status: 'loading' };
    if (query.isError) return { status: 'failed' };
    const data = query.data;
    if (!data || data.kind === 'waiting') return { status: 'loading' };
    return data.kind === 'ready' ? { status: 'ready', blob: data.blob } : { status: 'unavailable' };
}

/** The grid's state, from its first window: a workbook has no picture to wait for. */
/** A grid has no picture; one shared "ready" view, so it reads the same on every render (the held picture compares it). */
const GRID_READY: PreviewView = { status: 'ready', blob: new Blob() };

export function gridPreviewOf(query: ReturnType<typeof useFileGridWindows>[number] | undefined): PreviewView {
    if (query?.isError) return { status: 'failed' };
    const data = query?.data;
    if (!data) return { status: 'loading' };
    return data.kind === 'ready' ? GRID_READY : { status: 'unavailable' };
}

/** Which versions the file has in this chat, and which one is on screen. */
function useShownVersion(file: SideFileTarget | null, messages: readonly unknown[]) {
    const name = file?.name ?? '';
    const versions = useMemo(() => fileVersionsOf(messages, name), [messages, name]);
    const latest = versions.length ? versions[versions.length - 1] as FileVersion : null;
    const wanted = file?.version ?? null;
    const shown = (wanted === null ? undefined : versions.find((v) => v.version === wanted)) ?? latest;
    return { name, versions, latest, shown, isLatest: !!shown && shown === latest };
}

/** "Version 1 restored as version 4." */
function restoredText(done: Restored, t: TranslateFn): string | null {
    if (!done.version) return null;
    return t('chat_file_panel.restored_toast', 'Version {from} restored as version {version}.', { from: done.from, version: done.version });
}

/** What a restore made: the row it put in the chat (none in Documents), and the version it became. */
interface Restored { message: Record<string, unknown>; from: number; version: number }

/** Where a restore goes: Documents' own panel (`library`), a version the chat holds, or a version only Documents holds. */
export interface RestoreRoute { conversationId: string | null; library?: LibraryFileHooks; libraryId: string | null; heldByChat: boolean }

/**
 * The restore itself. In Documents through the library's route. In the chat a version the chat holds through the
 * chat (the next version of the file, a row in the chat); a version only Documents holds (a file put into the chat
 * at a later version) through the library's route, after which the file's new version is put into the chat.
 */
export async function restoreVia(shown: FileVersion, route: RestoreRoute): Promise<Restored> {
    const from = shown.version;
    if (route.library?.restore) return { message: {}, from, version: Number(await route.library.restore(from)) || 0 };
    if (!route.heldByChat && route.libraryId && route.conversationId) {
        const version = await restoreLibraryFile(route.libraryId, from);
        return { message: await putLibraryFileInChat(route.libraryId, route.conversationId), from, version };
    }
    const message = (await restoreFileVersion(shown.key, route.conversationId as string)).message;
    const info = message.fileRestore as { version?: unknown } | undefined;
    return { message, from, version: typeof info?.version === 'number' ? info.version : 0 };
}

/** Whether the chat itself holds this version of the file (else only Documents does). */
const heldBy = (chatMessages: readonly unknown[], name: string, shown: FileVersion | null): boolean => !!shown && fileVersionsOf(chatMessages, name).some((v) => v.key === shown.key);

function useRestore(shown: FileVersion | null, route: RestoreRoute, onDone: (message: Record<string, unknown>) => void) {
    const { t } = useTranslation();
    const queryClient = useQueryClient();
    const [restoring, setRestoring] = useState(false);
    const [failed, setFailed] = useState(false);
    const [count, setCount] = useState(0);
    const restore = async () => {
        if (!shown || restoring || !(route.library?.restore || route.conversationId)) return;
        setRestoring(true);
        setFailed(false);
        try {
            const done = await restoreVia(shown, route);
            onDone(done.message);
            if (route.libraryId) void queryClient.invalidateQueries({ queryKey: ['studio-documents', 'file', route.libraryId] });
            setCount((n) => n + 1);
            const said = restoredText(done, t);
            if (said) toast.success(said);
        } catch {
            setFailed(true);
        } finally {
            setRestoring(false);
        }
    };
    return { restoring, failed, restore, count };
}

/** Where the person was in the pages of each file, so a new version opens at the same place. */
function useScrollMemory(name: string): PagesScroll {
    const places = useRef(new Map<string, PagesPlace>());
    return useMemo(() => ({
        get: () => places.current.get(name.toLowerCase()) ?? null,
        set: (place: PagesPlace) => { places.current.set(name.toLowerCase(), place); },
    }), [name]);
}

/** The sheet on screen per file ('': the first one). */
function useSheet(name: string): [string, (sheet: string) => void] {
    const [at, setAt] = useState({ name, sheet: '' });
    return [at.name === name ? at.sheet : '', (sheet: string) => setAt({ name, sheet })];
}

interface GridArgs {
    mode: PanelMode | null;
    fileKey: string | null;
    sheet: string;
    onSheet: (sheet: string) => void;
    selected: SelectedItem[];
    flash: readonly string[];
    selectable: boolean;
    select: (items: SelectedItem[]) => void;
    ask: () => void;
    fullScreen: boolean;
    states: { loading: ReactNode; unavailable: ReactNode; failed: ReactNode };
}

function gridOf(a: GridArgs): ReactNode {
    if (a.mode !== 'grid' || !a.fileKey) return undefined;
    return (
        <SheetPanel key={a.fileKey} fileKey={a.fileKey} sheet={a.sheet} onSheet={a.onSheet} selected={a.selected} flash={a.flash}
            selectable={a.selectable} onSelect={a.select} onAsk={a.ask} floatingAsk={!a.fullScreen}
            loadingView={a.states.loading} unavailableView={a.states.unavailable} failedView={a.states.failed} />
    );
}

type HitMapData = NonNullable<ReturnType<typeof useFileHitMap>['data']>;
interface Held { name: string; blob: Blob; map: HitMapData | null }

/**
 * The last picture of this file that was ready, with its hit map. While a newer version of the same file is being
 * prepared, that picture stays on screen (`updating`) and its pages are drawn over in place once the new one is
 * there, instead of the whole file going to "Preparing the preview…" and loading again.
 */
function useHeldPicture(name: string, view: PreviewView, map: HitMapData | null): Held | null {
    const [held, setHeld] = useState<Held | null>(null);
    if (view.status === 'ready' && (held?.name !== name || held.blob !== view.blob || held.map !== map)) {
        setHeld({ name, blob: view.blob, map });
    }
    return held?.name === name ? held : null;
}

/** What the file shows as: its picture or grid, its hit map, and whether that is ready. */
function useShownFile(name: string, mode: PanelMode | null, fileKey: string | null, shown: FileVersion | null, sheet: string) {
    const preview = useFilePreview(mode === 'grid' ? null : fileKey);
    const map = useFileHitMap(fileKey, mode === 'objects');
    const gridHead = useFileGridWindows(mode === 'grid' ? fileKey : null, sheet, [0])[0];
    const fresh = mode === 'grid' ? gridPreviewOf(gridHead) : previewOf(preview, shown);
    const held = useHeldPicture(name, fresh, map.data ?? null);
    const ready = fresh.status === 'ready';
    // The changed objects are outlined once they can be seen: a presentation's with its map, the rest with the file.
    const visible = mode === 'objects' ? (ready ? map.data : undefined) : (ready || undefined);
    return { ...heldOrFresh(fresh, mode, held, map.data ?? null), visible };
}

/** The picture to show: the fresh one, or while a newer version of the file is prepared the one held before. */
function heldOrFresh(fresh: PreviewView, mode: PanelMode | null, held: Held | null, map: HitMapData | null) {
    if (fresh.status === 'loading' && mode !== 'grid' && held) return { view: { status: 'ready', blob: held.blob } as PreviewView, map: held.map, updating: true };
    return { view: fresh, map, updating: false };
}

/** The library file the panel's versions are: the chat's line of it, else Documents' own panel's file. */
const libraryIdOf = (fromChat: string | null, library: LibraryFileHooks | undefined): string | null => fromChat ?? library?.documentId ?? null;

/** The chat's cards learn which file and version the panel shows (the one on screen says "Open on the right"). */
function useAnnounceShown(name: string, shown: FileVersion | null) {
    const version = shown ? shown.version : null;
    useEffect(() => {
        setShownFile(name ? { name, version } : null);
    }, [name, version]);
    useEffect(() => () => setShownFile(null), []);
}

const NO_ITEMS: readonly SelectedItem[] = [];

/**
 * A Word file's paragraphs found on its pages by their text: those a new version changed (`flash`, outlined for a
 * moment), and those each selected quote lies in (every line of them marked). Only on the newest version (`latestKey`).
 */
function useWordPanelParagraphs(mode: PanelMode | null, latestKey: string | null, flash: readonly string[], selection: { name: string; items: readonly SelectedItem[] } | null, name: string) {
    const words = mode === 'words' ? latestKey : null;
    const flashParagraphs = useWordParagraphs(words, flash).data;
    const quoteParagraphs = useQuoteParagraphs(words, selection?.name === name ? selection.items : NO_ITEMS);
    return { flashParagraphs, quoteParagraphs };
}

function SideFilePanel(props: SideFilePanelProps) {
    const picture = props.state.file?.picture;
    const webSources = props.state.file?.webSources;
    if (picture) {
        const toolbar = props.toolbar ?? (webSources ? <BackToSources state={props.state} target={webSources} /> : undefined);
        return <PicturePanel state={props.state} name={props.state.file?.name ?? ''} versions={[1]} shown={null} src={picture} toolbar={toolbar} fullScreen={props.fullScreen} />;
    }
    const research = props.state.file?.research;
    if (research) return <ResearchActivityPanel state={props.state} target={research} messages={props.messages} fullScreen={props.fullScreen} />;
    if (webSources) return <WebSourcesPanel state={props.state} target={webSources} messages={props.messages} fullScreen={props.fullScreen} />;
    const local = props.state.file?.local;
    if (local) return <LocalFilePanel state={props.state} blob={local} fullScreen={props.fullScreen} openPdf={props.openPdf} />;
    if (isPictureName(props.state.file?.name)) return <SentPicturePanel {...props} />;
    return <SentFilePanel {...props} />;
}

export default memo(SideFilePanel);

/** A picture of the chat's files (a Documents picture put in with Edit, a version made of it): shown itself, at its version; there are no pages to make of it. */
function SentPicturePanel({ state, messages, toolbar, fullScreen = false, library }: SideFilePanelProps) {
    const line = useLibraryLine(messages, state.file?.name ?? '');
    const { name, versions, shown, isLatest } = useShownVersion(state.file, line.messages);
    const src = downloadUrlOf(shown ? shown.key : null, shown, library);
    if (!state.file || !shown || !src) return null;
    return <PicturePanel state={state} name={name} versions={versions.map((v) => v.version)} shown={isLatest ? null : shown.version} src={src} toolbar={toolbar} fullScreen={fullScreen} />;
}

/** Where the shown version downloads from: a library file's own route (Documents' panel, or a version of a Documents file in the chat), else the stored file. */
function downloadUrlOf(fileKey: string | null, shown: FileVersion | null, library?: LibraryFileHooks): string | null {
    if (!fileKey || !shown) return null;
    if (library) return library.downloadUrl(shown.version);
    const kept = libraryVersionOfKey(fileKey);
    return kept ? libraryFileDownloadUrl(kept.documentId, kept.version) : resolveUrl(storageFileUrl(fileKey)) || null;
}

/** Whether the shown version takes a selection: the newest, in the chat, where the file's kind allows it. */
function canSelect(readOnly: boolean | undefined, isLatest: boolean, mode: PanelMode | null, map: HitMapLike | null): boolean {
    if (readOnly || !isLatest) return false;
    return mode === 'objects' ? map?.selectable === true : mode !== null;
}

interface HitMapLike { selectable?: boolean }

function SentFilePanel({ state, messages: chatMessages, conversationId, onRestored, fullScreen = false, openPdf, readOnly, toolbar, library }: SideFilePanelProps) {
    const line = useLibraryLine(chatMessages, state.file?.name ?? '');
    const { name, versions, latest, shown, isLatest } = useShownVersion(state.file, line.messages);
    const focus = usePanelFocus(state);
    const mode = panelModeOf(name);
    const fileKey = shown ? shown.key : null;
    const [sheet, setSheet] = useSheet(name);
    const file = useShownFile(name, mode, fileKey, shown, sheet);
    const flash = useChangeFlash(shown, state.file, file.visible);
    const { flashParagraphs, quoteParagraphs } = useWordPanelParagraphs(mode, isLatest ? fileKey : null, flash, state.selection, name);
    const queryClient = useQueryClient();
    const restore = useRestore(shown, { conversationId, library, libraryId: line.documentId, heldByChat: heldBy(chatMessages, name, shown) }, (message) => { onRestored?.(message); state.showVersion(null); });
    const scroll = useScrollMemory(name);
    const [pageCount, setPageCount] = useState(0);
    // The one-time hint, kept per person in this browser.
    const [hintSeen, setHintSeen] = useStoredSwitch('fileViewerHintSeen');

    useAnnounceShown(name, shown);

    const ask = useAskInChat(state, fullScreen);

    if (!state.file) return null;
    const selected: SelectedItem[] = state.selection?.name === name ? state.selection.items : [];
    const select = (items: SelectedItem[]) => state.setSelection(items.length && shown
        ? { name, version: shown.version, items, ...(pageCount ? { pageCount } : {}) }
        : null);
    const retry = () => {
        if (fileKey) void queryClient.resetQueries({ queryKey: mode === 'grid' ? ['file-preview', 'grid', fileKey] : filePreviewKeys.pdf(fileKey) });
    };
    const downloadUrl = downloadUrlOf(fileKey, shown, library);
    // While a new version is prepared, the old picture shows: nothing on it can be pointed at until the new one is there.
    const selectable = canSelect(readOnly, isLatest, mode, file.map) && !file.updating;
    const shownFlash = isLatest ? flash : NO_REFS;
    const grid = gridOf({
        mode, fileKey, sheet, onSheet: setSheet, selected, flash: shownFlash, selectable, select, ask: () => ask(), fullScreen,
        states: { loading: <Preparing shownKey={fileKey} />, unavailable: <NoPreview downloadUrl={downloadUrl} name={name} />, failed: <Failed onRetry={retry} /> },
    });
    return (
        <LibraryLineContext.Provider value={libraryIdOf(line.documentId, library)}>
        <SideFileView
            name={name} mode={mode ?? 'objects'} grid={grid} scroll={scroll} onPageCount={setPageCount}
            versions={versions.map((v) => v.version)} steps={versions} shown={shown ? shown.version : null} isLatest={isLatest} shownKey={fileKey}
            preview={file.view} updating={file.updating} map={file.map} selectable={selectable} selected={selected} flash={shownFlash} flashParagraphs={flashParagraphs} quoteParagraphs={quoteParagraphs} onSelect={select}
            onStep={(v) => state.showVersion(latest && v === latest.version ? null : v)}
            onRestore={() => { void restore.restore(); }} restoring={restore.restoring} restoreFailed={restore.failed} restored={restore.count}
            onRetry={retry} onClose={focus.close} onBack={focus.back} headingRef={focus.headingRef} onAsk={ask} downloadUrl={downloadUrl} fullScreen={fullScreen} openPdf={openPdf}
            hintSeen={hintSeen} onHintSeen={() => setHintSeen(true)} emptyNote={!!state.file.fresh && versions.length <= 1} readOnly={readOnly} toolbar={toolbar} canRestore={!!library?.restore}
        />
        </LibraryLineContext.Provider>
    );
}
