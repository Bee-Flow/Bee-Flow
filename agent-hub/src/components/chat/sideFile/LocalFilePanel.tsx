// A file still in the composer, shown in the panel before the message is sent. Nothing of it is on the server
// yet: a PDF is drawn from its own bytes (pdf.js, like every PDF in the panel); a Word, Excel or PowerPoint file needs
// the server to make its picture, so the panel says it shows once the message is sent. Nothing can be selected
// here: what is selected is read from the sent copy, and there is nothing to download (the person has the file).
// Once sent, the panel switches to that copy by itself (useSideFileState `sent`).
import type { SideFileState } from '@/AgentHub/useSideFileState';
import type { OpenPdf } from '@/components/shared/pdf/usePdfDocument';
import { panelModeOf } from './fileVersions';
import SideFileView, { type PreviewView } from './SideFileView';
import usePanelFocus from './usePanelFocus';

const NOTHING: readonly never[] = [];
const ignore = () => undefined;

export default function LocalFilePanel({ state, blob, fullScreen = false, openPdf }: { state: SideFileState; blob: Blob; fullScreen?: boolean; openPdf?: OpenPdf }) {
    const name = state.file?.name ?? '';
    const mode = panelModeOf(name);
    const focus = usePanelFocus(state);
    const preview: PreviewView = mode === 'pdf' ? { status: 'ready', blob } : { status: 'unsent' };
    return (
        <SideFileView
            name={name} mode={mode ?? 'pdf'} versions={[]} shown={null} isLatest shownKey={null}
            preview={preview} map={null} selectable={false} selected={NOTHING} flash={NOTHING}
            onSelect={ignore} onStep={ignore} onRestore={ignore} restoring={false} restoreFailed={false} onRetry={ignore}
            onClose={focus.close} onBack={focus.back} headingRef={focus.headingRef} onAsk={ignore}
            downloadUrl={null} fullScreen={fullScreen} openPdf={openPdf} hintSeen onHintSeen={ignore}
        />
    );
}
