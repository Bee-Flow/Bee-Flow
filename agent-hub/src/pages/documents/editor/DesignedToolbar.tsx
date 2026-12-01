// The bar of a designed document (a letter, a quote, a presentation, a
// template being filled in): the one editor bar (EditorBar) with its five
// controls. Ask Bee opens the document's own assistant; Download holds the
// PDF (and PowerPoint for a presentation), Print and the template file; the
// three-dot menu holds the rest: rename, editing or reading, house style,
// outline, find, comments, history, shortcuts, edit template, filing, and
// opening the full screen from beside a chat. While a template is filled in
// there is no Viewing/Editing switch: the steps say where the person is.

import {
    BookOpenText, Eye, FileDown, History, Keyboard, ListTree, Maximize2, MessageSquare, PencilRuler, Pencil, Presentation, Printer, Search, Stamp,
} from 'lucide-react';
import { useState } from 'react';
import { exportTemplateFile } from '@/api/templateFileApi';
import { logger } from '@/utils/logger';
import useTranslation from '@/hooks/useTranslation';
import type { People, StudioDocument } from '../documentQueries';
import type { PresencePeer } from '../useSectionPresence';
import type { SaveState } from '../useDocumentAutosave';
import EditorBar, { type EditorMenuItem } from './EditorBar';
import { useEditorShare, useFilingItem, useProjectItem, useRenameItem } from './editorBarParts';
import PresenceAvatars from './PresenceAvatars';
import SaveStatusChip from './SaveStatusChip';

export type EditorMode = 'viewing' | 'editing';
export type SidePanel = 'outline' | 'history' | 'comments' | 'suggestions' | null;

export interface DesignedToolbarProps {
    doc: StudioDocument;
    isPanel: boolean;
    readOnly: boolean;
    mode: EditorMode;
    onMode: (mode: EditorMode) => void;
    save: { state: SaveState; lastSavedAt: Date | null; onRetry: () => void; onResolve: () => void };
    presence: { peers: PresencePeer[]; people: People; sectionLabel: (id: string | null) => string | null };
    side: SidePanel;
    onSide: (panel: SidePanel) => void;
    canComment: boolean;
    findOpen: boolean;
    onFind: () => void;
    onShortcuts: () => void;
    downloading: boolean;
    onLeave: () => void;
    onRename: (name: string) => void;
    /** Moves when the saved name should be shown again (a refused rename). */
    nameKey?: number;
    onToggleHouseStyle: () => void;
    onOpenInStudio?: () => void;
    onPrint: () => void;
    /** Saves the settings and the typed text: the template file is built from the stored document. */
    onBeforeExport?: () => Promise<void>;
    onDownload: (format: 'pdf' | 'pptx') => void;
    /** The reader: the owner shares the document from here. */
    currentUserId?: string | null;
    /** Ask Bee: the document's assistant, open or not. */
    onAskBee?: () => void;
    askBeeOpen?: boolean;
    /** A template being filled in: no Viewing/Editing switch; "Edit template" opens the template's tools. */
    fillOnly?: boolean;
    onEditTemplate?: () => void;
}

/** The document as a .bftemplate file (body, stylesheet, fields, design), to import in another Bee Flow or library. */
function useTemplateFileExport(id: string, name: string, before?: () => Promise<void>) {
    const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle');
    const run = async () => {
        setState('busy');
        try {
            // The file is built from the stored document: save what was typed first.
            await before?.();
            await exportTemplateFile(id, name);
            setState('idle');
        } catch (err) {
            logger.debug('template file export failed', err);
            setState('failed');
        }
    };
    return { state, run };
}

function useDownloads(props: DesignedToolbarProps, exportFile: ReturnType<typeof useTemplateFileExport>): EditorMenuItem[] {
    const { t } = useTranslation();
    const { doc, isPanel, downloading } = props;
    const isDeck = doc.docType === 'presentation';
    return [
        ...(isDeck ? [{ id: 'pptx', label: t('documents.download_pptx', 'Download PowerPoint'), icon: Presentation, disabled: downloading, onSelect: () => props.onDownload('pptx') }] : []),
        { id: 'pdf', label: t('documents.download_pdf', 'Download PDF'), icon: FileDown, disabled: downloading, onSelect: () => props.onDownload('pdf') },
        { id: 'print', label: t('documents.print', 'Print'), icon: Printer, disabled: downloading, onSelect: props.onPrint },
        ...(!isPanel ? [{ id: 'template-file', label: t('doc_template_file.export_button', 'Template file'), icon: FileDown, disabled: exportFile.state === 'busy', onSelect: () => { void exportFile.run(); } }] : []),
    ];
}

/** Reading or editing; a template being filled in has neither (the steps say where the person is), but "Edit template". */
function modeItem(props: DesignedToolbarProps, t: ReturnType<typeof useTranslation>['t']): EditorMenuItem | false {
    const { readOnly, mode, fillOnly = false } = props;
    if (fillOnly) return !!props.onEditTemplate && { id: 'edit-template', label: t('doc_members.edit_template', 'Edit template'), icon: PencilRuler, onSelect: props.onEditTemplate };
    if (readOnly) return false;
    if (mode === 'editing') return { id: 'viewing', label: t('doc_redesign.menu.read', 'Read without editing'), icon: Eye, onSelect: () => props.onMode('viewing') };
    const isDeck = props.doc.docType === 'presentation';
    return { id: 'editing', label: isDeck ? t('doc_redesign.menu.edit_outline', 'Edit the outline') : t('doc_redesign.menu.edit_text', 'Edit the text'), icon: Pencil, onSelect: () => props.onMode('editing') };
}

function useMoreItems(props: DesignedToolbarProps): EditorMenuItem[] {
    const { t } = useTranslation();
    const { doc, readOnly, side } = props;
    const isDeck = doc.docType === 'presentation';
    const usesHouseStyle = doc.settings?.houseStyle !== false;
    const toggle = (panel: SidePanel) => props.onSide(side === panel ? null : panel);
    const items: Array<EditorMenuItem | false> = [
        modeItem(props, t),
        !readOnly && {
            id: 'house-style', icon: Stamp, onSelect: props.onToggleHouseStyle,
            label: usesHouseStyle ? t('doc_redesign.menu.house_style_off', 'Stop using the house style') : t('doc_redesign.menu.house_style_on', 'Use the house style'),
        },
        !isDeck && { id: 'outline', label: t('documents.outline.title', 'Outline'), icon: ListTree, onSelect: () => toggle('outline') },
        !isDeck && { id: 'find', label: t('documents.find.label', 'Find in document'), icon: Search, onSelect: props.onFind },
        props.canComment && { id: 'comments', label: t('documents.comments', 'Comments'), icon: MessageSquare, onSelect: () => toggle('comments') },
        { id: 'history', label: t('documents.history', 'History'), icon: History, onSelect: () => toggle('history') },
        { id: 'shortcuts', label: t('documents.shortcuts.title', 'Keyboard shortcuts'), icon: Keyboard, onSelect: props.onShortcuts },
        props.isPanel && !!props.onOpenInStudio && { id: 'full-screen', label: t('doc_redesign.menu.full_screen', 'Open full screen'), icon: Maximize2, onSelect: props.onOpenInStudio },
    ];
    return items.filter((x): x is EditorMenuItem => !!x);
}

export default function DesignedToolbar(props: DesignedToolbarProps) {
    const { t } = useTranslation();
    const { doc, isPanel, readOnly } = props;
    const exportFile = useTemplateFileExport(doc.id, doc.name, props.onBeforeExport);
    const filing = useFilingItem(doc, props.currentUserId ?? null, { isPanel, onLeave: props.onLeave });
    const share = useEditorShare(doc, props.currentUserId ?? null, filing.open);
    const rename = useRenameItem(doc.name, !readOnly, props.onRename);
    const downloads = useDownloads(props, exportFile);
    const more = [...(rename.item ? [rename.item] : []), ...useMoreItems(props), ...filing.items, ...useProjectItem(doc.projectId, isPanel)];
    const status = (
        <>
            {readOnly
                ? <span className="text-xs text-[var(--text-tertiary)]" data-testid="document-view-only"><BookOpenText size={13} className="mr-1 inline" aria-hidden="true" />{t('spreadsheet.view_only', 'View only')}</span>
                : <SaveStatusChip state={props.save.state} lastSavedAt={props.save.lastSavedAt} onRetry={props.save.onRetry} onResolve={props.save.onResolve} />}
            <PresenceAvatars peers={props.presence.peers} people={props.presence.people} sectionLabel={props.presence.sectionLabel} />
            {exportFile.state === 'failed' && <span role="alert" className="text-xs text-[var(--error)]">{t('doc_template_file.export_failed_short', 'Export failed')}</span>}
        </>
    );
    return (
        <div className="shrink-0" data-testid="document-toolbar" data-drawer-anchor="">
            <EditorBar key={props.nameKey ?? 0} name={doc.name} onRename={readOnly ? undefined : props.onRename} isPanel={isPanel} onLeave={props.onLeave} status={status}
                {...share.bar}
                askBee={{ onClick: () => props.onAskBee?.(), pressed: props.askBeeOpen, disabled: !props.onAskBee }}
                downloads={downloads} more={more} />
            {share.dialog}
            {rename.dialog}
            {filing.dialog}
        </div>
    );
}
