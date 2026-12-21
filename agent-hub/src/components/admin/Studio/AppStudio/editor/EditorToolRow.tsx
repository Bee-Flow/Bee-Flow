import DraftHistory from './DraftHistory';
import ScreenLayoutTools from './ScreenLayoutTools';
import ScreenTabs from './ScreenTabs';
import BreakpointSwitch from './BreakpointSwitch';
import { useAppEditor } from '../state/AppEditorContext';
import type { AppDefinition } from '../inspector/appDefinition';
import type { AppEditorValue } from '../state/appEditorState';

interface EditorToolRowProps {
    onCommit?: (def: AppDefinition) => void;
    canUndo?: boolean;
    canRedo?: boolean;
    onUndo?: () => void;
    onRedo?: () => void;
}

/** Editing tools stay next to the active screen. On narrow canvases the
 * screen tabs and Insert button may wrap without clipping their menus. */
export default function EditorToolRow({ onCommit, canUndo, canRedo, onUndo, onRedo }: EditorToolRowProps) {
    const { streamLock } = useAppEditor() as AppEditorValue;
    return (
        <div
            className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b px-3 py-1.5 text-xs border-[var(--border-default)] bg-[var(--bg-primary)]"
            data-testid="editor-tool-row"
        >
            <DraftHistory canUndo={canUndo} canRedo={canRedo} onUndo={onUndo} onRedo={onRedo} />
            <BreakpointSwitch disabled={streamLock} />
            <span aria-hidden="true" className="h-5 w-px shrink-0 bg-[var(--border-default)]" />
            <ScreenTabs onCommit={onCommit} inline />
            <ScreenLayoutTools onCommit={onCommit} />
        </div>
    );
}
