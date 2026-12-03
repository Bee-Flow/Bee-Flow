// A file still in the composer, shown in the panel before the message is sent. A PDF is drawn from its own bytes
// (pdf.js, like every PDF in the panel). A Word, Excel or PowerPoint file needs the server to make its picture: it is
// kept for as long as the panel shows it under the person's own drafts (useFileDraft), and drawn through the same
// preview routes as a sent file; when it cannot be kept the panel says it shows once the message is sent. What the
// person selects here goes with the message that carries the file (the server finds the file among that message's own
// attachments, usecases/ai/directChat/fileSelection.mts) as version 1; there is nothing to download (the person has the
// file). Once sent, the panel switches to that copy by itself (useSideFileState `sent`), and the draft is removed.
import { useState, type ReactNode } from 'react';
import { useFilePreview, useFileHitMap } from '@/api/queries/filePreviews';
import type { SideFileState } from '@/AgentHub/useSideFileState';
import type { OpenPdf } from '@/components/shared/pdf/usePdfDocument';
import { useStoredSwitch } from '@/hooks/useStoredSwitch';
import { panelModeOf, type PanelMode } from './fileVersions';
import type { SelectedItem } from './fileSelection';
import { focusComposer } from './sideFileEvents';
import SideFileView, { Failed, NoPreview, Preparing, type PreviewView } from './SideFileView';
import SheetPanel from './grid/SheetPanel';
import useFileDraft, { type FileDraft, type FileDraftApi } from './useFileDraft';
import usePanelFocus from './usePanelFocus';

const NOTHING: readonly never[] = [];
const ignore = () => undefined;

/** A file not sent yet is version 1 of its name once the message carries it. */
const DRAFT_VERSION = 1;

/** What the panel shows of the kept draft: its picture as it comes, or that it shows once sent. */
function draftView(mode: PanelMode | null, blob: Blob, draft: FileDraft, preview: ReturnType<typeof useFilePreview>): PreviewView {
    if (mode === 'pdf') return { status: 'ready', blob };
    if (draft.failed) return { status: 'unsent' };
    if (!draft.key || mode === 'grid') return { status: 'loading' };
    if (preview.isError) return { status: 'failed' };
    const data = preview.data;
    if (!data || data.kind === 'waiting') return { status: 'loading' };
    return data.kind === 'ready' ? { status: 'ready', blob: data.blob } : { status: 'unavailable' };
}

interface Selecting {
    selected: SelectedItem[];
    select: (items: SelectedItem[]) => void;
    ask: () => void;
    floatingAsk: boolean;
}

/** A workbook's own grid, read from the kept draft. */
function DraftGrid({ fileKey, retry, selecting }: { fileKey: string; retry: () => void; selecting: Selecting }): ReactNode {
    const [sheet, setSheet] = useState('');
    return (
        <SheetPanel key={fileKey} fileKey={fileKey} sheet={sheet} onSheet={setSheet} selected={selecting.selected} flash={NOTHING}
            selectable onSelect={selecting.select} onAsk={selecting.ask} floatingAsk={selecting.floatingAsk}
            loadingView={<Preparing shownKey={fileKey} />} unavailableView={<NoPreview downloadUrl={null} name="" />} failedView={<Failed onRetry={retry} />} />
    );
}

/** Whether the draft can be pointed at: a PDF always, an Office file once it is kept (a deck needs its object map). */
function draftSelectable(mode: PanelMode | null, draft: FileDraft, mapSelectable: boolean): boolean {
    if (mode === 'pdf') return true;
    if (!draft.key) return false;
    return mode === 'objects' ? mapSelectable : mode !== null;
}

interface LocalFilePanelProps {
    state: SideFileState;
    blob: Blob;
    fullScreen?: boolean;
    openPdf?: OpenPdf;
    /** Keeping and removing the draft (tests hand in their own). */
    draftApi?: FileDraftApi;
}

export default function LocalFilePanel({ state, blob, fullScreen = false, openPdf, draftApi }: LocalFilePanelProps) {
    const name = state.file?.name ?? '';
    const mode = panelModeOf(name);
    const focus = usePanelFocus(state);
    const draft = useFileDraft(mode && mode !== 'pdf' ? blob : null, name, draftApi);
    const preview = useFilePreview(mode === 'grid' ? null : draft.key);
    const map = useFileHitMap(draft.key, mode === 'objects');
    const [pageCount, setPageCount] = useState(0);
    const [hintSeen, setHintSeen] = useStoredSwitch('fileViewerHintSeen');
    const view = draftView(mode, blob, draft, preview);
    const retry = () => { void preview.refetch(); };
    const selected: SelectedItem[] = state.selection?.name === name ? state.selection.items : [];
    const select = (items: SelectedItem[]) => state.setSelection(items.length
        ? { name, version: DRAFT_VERSION, items, ...(pageCount ? { pageCount } : {}) }
        : null);
    const ask = (typed?: string) => {
        if (fullScreen) state.dismiss();
        focusComposer(typed ?? '');
    };
    const selecting: Selecting = { selected, select, ask: () => ask(), floatingAsk: !fullScreen };
    const grid = mode === 'grid' && draft.key ? <DraftGrid fileKey={draft.key} retry={retry} selecting={selecting} /> : undefined;
    return (
        <SideFileView
            name={name} mode={mode ?? 'pdf'} grid={grid} versions={[]} shown={null} isLatest shownKey={draft.key} onPageCount={setPageCount}
            preview={view} map={map.data ?? null} selectable={draftSelectable(mode, draft, map.data?.selectable === true)} selected={selected} flash={NOTHING}
            onSelect={select} onStep={ignore} onRestore={ignore} restoring={false} restoreFailed={false} onRetry={retry}
            onClose={focus.close} onBack={focus.back} headingRef={focus.headingRef} onAsk={ask}
            downloadUrl={null} fullScreen={fullScreen} openPdf={openPdf} hintSeen={hintSeen} onHintSeen={() => setHintSeen(true)}
        />
    );
}
