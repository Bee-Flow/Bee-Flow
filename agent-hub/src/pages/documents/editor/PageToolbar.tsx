// The bar of a page: the one editor bar (EditorBar) with its five controls.
// Ask Bee opens the chat about this page beside it; Download holds the PDF,
// the Word file and Print; the three-dot menu holds rename, outline, find, Bee's
// suggestions, comments, history, filing and, beside a chat, the full screen.
// Between the name and the controls: live presence, or the save state of a
// page saved by revision, and, while Bee has open suggestions on the page
// (also ones left from an earlier chat), a chip with their count that opens
// and closes the suggestions panel.

import { FileDown, FileType2, History, ListTree, Maximize2, MessageSquare, Printer, Search, Sparkles } from 'lucide-react';
import CollabPresence from '@/editor/react/CollabPresence';
import type { CollabHandle } from '@/editor/collab/useCollab';
import useTranslation from '@/hooks/useTranslation';
import type { StudioDocument } from '../documentQueries';
import type { SaveState } from '../useDocumentAutosave';
import type { SidePanel } from './DesignedToolbar';
import EditorBar, { type EditorMenuItem } from './EditorBar';
import { useEditorShare, useFilingItem, useProjectItem, useRenameItem } from './editorBarParts';
import SaveStatusChip from './SaveStatusChip';

export interface PageToolbarProps {
    doc: StudioDocument;
    isPanel: boolean;
    readOnly: boolean;
    live: CollabHandle | null;
    save: { state: SaveState; lastSavedAt: Date | null; onRetry: () => void; onResolve: () => void };
    side: SidePanel;
    onSide: (panel: SidePanel) => void;
    canComment: boolean;
    /** Suggestions the AI made that nobody has accepted or rejected yet. */
    openSuggestions?: number;
    downloading: boolean;
    onLeave: () => void;
    /** Settles once the rename is saved or refused. */
    onRename: (name: string) => void | Promise<void>;
    onFind: () => void;
    onPrint: () => void;
    onDownload: (format: 'pdf' | 'docx') => void;
    onOpenInStudio?: () => void;
    /** The reader: the owner shares the page from here. */
    currentUserId?: string | null;
    /** Ask Bee: the chat about this page, open or not. */
    onAskBee?: () => void;
    askBeeOpen?: boolean;
}

function useMoreItems(props: PageToolbarProps): EditorMenuItem[] {
    const { t } = useTranslation();
    const { side, isPanel } = props;
    const toggle = (panel: SidePanel) => props.onSide(side === panel ? null : panel);
    const open = props.openSuggestions ?? 0;
    const items: Array<EditorMenuItem | false> = [
        { id: 'outline', label: t('documents.outline.title', 'Outline'), icon: ListTree, onSelect: () => toggle('outline') },
        { id: 'find', label: t('documents.find.label', 'Find in document'), icon: Search, onSelect: props.onFind },
        (open > 0 || side === 'suggestions') && { id: 'suggestions', label: t('suggestions.open_count', 'Suggestions ({count})', { count: open }), icon: Sparkles, onSelect: () => toggle('suggestions') },
        props.canComment && { id: 'comments', label: t('documents.comments', 'Comments'), icon: MessageSquare, onSelect: () => toggle('comments') },
        { id: 'history', label: t('documents.history', 'History'), icon: History, onSelect: () => toggle('history') },
        isPanel && !!props.onOpenInStudio && { id: 'full-screen', label: t('doc_redesign.menu.full_screen', 'Open full screen'), icon: Maximize2, onSelect: props.onOpenInStudio },
    ];
    return items.filter((x): x is EditorMenuItem => !!x);
}

/** "Suggestions (3)": status beside the save state, so waiting suggestions are seen without the menu. */
function SuggestionsChip({ count, open, onToggle }: { count: number; open: boolean; onToggle: () => void }) {
    const { t } = useTranslation();
    if (count <= 0) return null;
    return (
        <button type="button" onClick={onToggle} aria-pressed={open} data-testid="document-suggestions-toggle"
            className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full bg-[var(--ui-accent-soft)] px-2 text-[length:var(--ui-text-xs)] font-medium text-[var(--ui-accent-ink)] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ui-accent)]">
            <Sparkles size={12} aria-hidden="true" />{t('suggestions.open_count', 'Suggestions ({count})', { count })}
        </button>
    );
}

export default function PageToolbar(props: PageToolbarProps) {
    const { t } = useTranslation();
    const { doc, isPanel } = props;
    const filing = useFilingItem(doc, props.currentUserId ?? null, { isPanel, onLeave: props.onLeave });
    const share = useEditorShare(doc, props.currentUserId ?? null, filing.open);
    const rename = useRenameItem(doc.name, !props.readOnly, props.onRename);
    const downloads: EditorMenuItem[] = [
        { id: 'pdf', label: t('documents.download_pdf', 'Download PDF'), icon: FileDown, disabled: props.downloading, onSelect: () => props.onDownload('pdf') },
        { id: 'docx', label: t('documents_editor.download.word', 'Download Word'), icon: FileType2, disabled: props.downloading, onSelect: () => props.onDownload('docx') },
        { id: 'print', label: t('documents.print', 'Print'), icon: Printer, disabled: props.downloading, onSelect: props.onPrint },
    ];
    const more = [...(rename.item ? [rename.item] : []), ...useMoreItems(props), ...filing.items, ...useProjectItem(doc.projectId, isPanel)];
    const status = (
        <>
            {props.live
                ? <CollabPresence handle={props.live} />
                : <SaveStatusChip state={props.save.state} lastSavedAt={props.save.lastSavedAt} onRetry={props.save.onRetry} onResolve={props.save.onResolve} />}
            <SuggestionsChip count={props.openSuggestions ?? 0} open={props.side === 'suggestions'}
                onToggle={() => props.onSide(props.side === 'suggestions' ? null : 'suggestions')} />
        </>
    );
    return (
        <div className="shrink-0" data-testid="page-toolbar">
            <EditorBar name={doc.name} onRename={props.readOnly ? undefined : (name) => { void props.onRename(name); }} isPanel={isPanel} onLeave={props.onLeave} status={status} {...share.bar}
                askBee={{ onClick: () => props.onAskBee?.(), pressed: props.askBeeOpen, disabled: !props.onAskBee }} downloads={downloads} more={more} />
            {share.dialog}
            {rename.dialog}
            {filing.dialog}
        </div>
    );
}
