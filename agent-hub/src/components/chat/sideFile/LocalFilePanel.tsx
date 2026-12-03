// A file still in the composer, shown in the panel before the message is sent. A PDF is drawn from its own bytes
// (pdf.js, like every PDF in the panel). A Word, Excel or PowerPoint file needs the server to make its picture: it is
// kept for as long as the panel shows it under the person's own drafts (useFileDraft), and drawn through the same
// preview routes as a sent file; when it cannot be kept the panel says it shows once the message is sent. Nothing can be
// selected here: what is selected is read from the sent copy, and there is nothing to download (the person has the
// file). Once sent, the panel switches to that copy by itself (useSideFileState `sent`), and the draft is removed.
import { useState, type ReactNode } from 'react';
import { useFilePreview, useFileHitMap } from '@/api/queries/filePreviews';
import type { SideFileState } from '@/AgentHub/useSideFileState';
import type { OpenPdf } from '@/components/shared/pdf/usePdfDocument';
import { panelModeOf, type PanelMode } from './fileVersions';
import SideFileView, { Failed, NoPreview, Preparing, type PreviewView } from './SideFileView';
import SheetPanel from './grid/SheetPanel';
import useFileDraft, { type FileDraft, type FileDraftApi } from './useFileDraft';
import usePanelFocus from './usePanelFocus';

const NOTHING: readonly never[] = [];
const ignore = () => undefined;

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

/** A workbook's own grid, read from the kept draft; nothing selectable. */
function DraftGrid({ fileKey, retry }: { fileKey: string; retry: () => void }): ReactNode {
    const [sheet, setSheet] = useState('');
    return (
        <SheetPanel key={fileKey} fileKey={fileKey} sheet={sheet} onSheet={setSheet} selected={NOTHING} flash={NOTHING}
            selectable={false} onSelect={ignore} onAsk={ignore} floatingAsk={false}
            loadingView={<Preparing shownKey={fileKey} />} unavailableView={<NoPreview downloadUrl={null} name="" />} failedView={<Failed onRetry={retry} />} />
    );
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
    const view = draftView(mode, blob, draft, preview);
    const retry = () => { void preview.refetch(); };
    const grid = mode === 'grid' && draft.key ? <DraftGrid fileKey={draft.key} retry={retry} /> : undefined;
    return (
        <SideFileView
            name={name} mode={mode ?? 'pdf'} grid={grid} versions={[]} shown={null} isLatest shownKey={draft.key}
            preview={view} map={map.data ?? null} selectable={false} selected={NOTHING} flash={NOTHING}
            onSelect={ignore} onStep={ignore} onRestore={ignore} restoring={false} restoreFailed={false} onRetry={retry}
            onClose={focus.close} onBack={focus.back} headingRef={focus.headingRef} onAsk={ignore}
            downloadUrl={null} fullScreen={fullScreen} openPdf={openPdf} hintSeen onHintSeen={ignore}
        />
    );
}
