// The file panel beside the chat: a person's PDF or Office file in its real layout, one version at
// a time, where they select something and ask the AI to change it. Versions come from the chat's
// own messages (fileVersions.ts), and for a file of Documents from the library as well (libraryLine.ts); the picture, the hit map and a workbook's grid from
// /api/file-previews (api/queries/filePreviews.ts). How a file is shown depends on its kind
// (panelModeOf): a presentation's objects, a Word file's or a PDF's text (and a PDF's areas), a
// workbook's cells. A new version of the file arrives with the refs it changed, which are outlined
// for about two seconds. On a phone it is a full-screen viewer (`fullScreen`). A file still in the composer is
// shown from its own bytes (LocalFilePanel) until the message is sent.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { filePreviewKeys, restoreFileVersion, useFileGridWindows, useFileHitMap, useFilePreview, useWordParagraphs } from '@/api/queries/filePreviews';
import { useStoredSwitch } from '@/hooks/useStoredSwitch';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import { toast } from '@/components/shared/Toast';
import type { OpenPdf } from '@/components/shared/pdf/usePdfDocument';
import type { SideFileState, SideFileTarget } from '@/AgentHub/useSideFileState';
import { resolveUrl } from '../MessageItem/messageItemHelpers';
import { fileVersionsOf, panelModeOf, storageFileUrl, type FileVersion, type PanelMode } from './fileVersions';
import { setShownFile } from './sideFileEvents';
import SideFileView, { Failed, NoPreview, Preparing, type PreviewView } from './SideFileView';
import type { PagesPlace, PagesScroll } from './FilePages';
import SheetPanel from './grid/SheetPanel';
import LocalFilePanel from './LocalFilePanel';
import PicturePanel from './PicturePanel';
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
function gridPreviewOf(query: ReturnType<typeof useFileGridWindows>[number] | undefined): PreviewView {
    if (query?.isError) return { status: 'failed' };
    const data = query?.data;
    if (!data) return { status: 'loading' };
    return data.kind === 'ready' ? { status: 'ready', blob: new Blob() } : { status: 'unavailable' };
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

/** "Version 1 restored as version 4.", from the row the restore put in the chat. */
function restoredText(message: Record<string, unknown>, t: TranslateFn): string | null {
    const info = message.fileRestore as { from?: unknown; version?: unknown } | undefined;
    if (typeof info?.from !== 'number' || typeof info.version !== 'number') return null;
    return t('chat_file_panel.restored_toast', 'Version {from} restored as version {version}.', { from: info.from, version: info.version });
}

/** "Restore this version": the server stores it as the newest and puts it in the chat; a toast says it is done. */
/** The restore itself: a library file through its own route (the library's next version), else through the chat. */
async function restoreVia(shown: FileVersion, conversationId: string | null, library?: LibraryFileHooks): Promise<Record<string, unknown>> {
    if (library?.restore) {
        await library.restore(shown.version);
        return {};
    }
    return (await restoreFileVersion(shown.key, conversationId as string)).message;
}

function useRestore(shown: FileVersion | null, conversationId: string | null, onDone: (message: Record<string, unknown>) => void, library?: LibraryFileHooks) {
    const { t } = useTranslation();
    const [restoring, setRestoring] = useState(false);
    const [failed, setFailed] = useState(false);
    const [count, setCount] = useState(0);
    const restore = async () => {
        if (!shown || restoring || !(library?.restore || conversationId)) return;
        setRestoring(true);
        setFailed(false);
        try {
            const message = await restoreVia(shown, conversationId, library);
            onDone(message);
            setCount((n) => n + 1);
            const said = restoredText(message, t);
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

/** What the file shows as: its picture or grid, its hit map, and whether that is ready. */
function useShownFile(mode: PanelMode | null, fileKey: string | null, shown: FileVersion | null, sheet: string) {
    const preview = useFilePreview(mode === 'grid' ? null : fileKey);
    const map = useFileHitMap(fileKey, mode === 'objects');
    const gridHead = useFileGridWindows(mode === 'grid' ? fileKey : null, sheet, [0])[0];
    const view = mode === 'grid' ? gridPreviewOf(gridHead) : previewOf(preview, shown);
    const ready = view.status === 'ready';
    // The changed objects are outlined once they can be seen: a presentation's with its map, the rest with the file.
    const visible = mode === 'objects' ? (ready ? map.data : undefined) : (ready || undefined);
    return { view, map: map.data ?? null, visible };
}

/** A Word file's changed paragraphs with their text, so they are found on its pages and outlined. */
function useFlashParagraphs(mode: PanelMode | null, latestKey: string | null, flash: readonly string[]) {
    return useWordParagraphs(mode === 'words' ? latestKey : null, flash).data;
}

export default function SideFilePanel(props: SideFilePanelProps) {
    const picture = props.state.file?.picture;
    if (picture) return <PicturePanel state={props.state} name={props.state.file?.name ?? ''} versions={[1]} shown={null} src={picture} toolbar={props.toolbar} fullScreen={props.fullScreen} />;
    const local = props.state.file?.local;
    if (local) return <LocalFilePanel state={props.state} blob={local} fullScreen={props.fullScreen} openPdf={props.openPdf} />;
    return <SentFilePanel {...props} />;
}

/** Where the shown version downloads from: a library file's own route, else the stored file. */
function downloadUrlOf(fileKey: string | null, shown: FileVersion | null, library?: LibraryFileHooks): string | null {
    if (!fileKey || !shown) return null;
    return library ? library.downloadUrl(shown.version) : resolveUrl(storageFileUrl(fileKey)) || null;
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
    const file = useShownFile(mode, fileKey, shown, sheet);
    const flash = useChangeFlash(shown, state.file, file.visible);
    const flashParagraphs = useFlashParagraphs(mode, isLatest ? fileKey : null, flash);
    const queryClient = useQueryClient();
    const restore = useRestore(shown, conversationId, (message) => { onRestored?.(message); state.showVersion(null); }, library);
    const scroll = useScrollMemory(name);
    const [pageCount, setPageCount] = useState(0);
    // The one-time hint, kept per person in this browser.
    const [hintSeen, setHintSeen] = useStoredSwitch('fileViewerHintSeen');

    useEffect(() => {
        setShownFile(name || null);
        return () => setShownFile(null);
    }, [name]);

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
    const selectable = canSelect(readOnly, isLatest, mode, file.map);
    const shownFlash = isLatest ? flash : NO_REFS;
    const grid = gridOf({
        mode, fileKey, sheet, onSheet: setSheet, selected, flash: shownFlash, selectable, select, ask: () => ask(), fullScreen,
        states: { loading: <Preparing shownKey={fileKey} />, unavailable: <NoPreview downloadUrl={downloadUrl} name={name} />, failed: <Failed onRetry={retry} /> },
    });
    return (
        <LibraryLineContext.Provider value={line.documentId}>
        <SideFileView
            name={name} mode={mode ?? 'objects'} grid={grid} scroll={scroll} onPageCount={setPageCount}
            versions={versions.map((v) => v.version)} steps={versions} shown={shown ? shown.version : null} isLatest={isLatest} shownKey={fileKey}
            preview={file.view} map={file.map} selectable={selectable} selected={selected} flash={shownFlash} flashParagraphs={flashParagraphs} onSelect={select}
            onStep={(v) => state.showVersion(latest && v === latest.version ? null : v)}
            onRestore={() => { void restore.restore(); }} restoring={restore.restoring} restoreFailed={restore.failed} restored={restore.count}
            onRetry={retry} onClose={focus.close} onBack={focus.back} headingRef={focus.headingRef} onAsk={ask} downloadUrl={downloadUrl} fullScreen={fullScreen} openPdf={openPdf}
            hintSeen={hintSeen} onHintSeen={() => setHintSeen(true)} readOnly={readOnly} toolbar={toolbar} canRestore={!!library?.restore}
        />
        </LibraryLineContext.Provider>
    );
}
