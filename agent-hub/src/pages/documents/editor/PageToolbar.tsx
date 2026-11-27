// The toolbar of a page: back, name, live presence (or the save status of a
// page saved by revision), and the side panels, print and download.

import { useEffect, useRef } from 'react';
import { ArrowLeft, Download, History, ListTree, Loader2, Maximize2, MessageSquare, Printer, Search, Sparkles, X } from 'lucide-react';
import CollabPresence from '@/editor/react/CollabPresence';
import type { CollabHandle } from '@/editor/collab/useCollab';
import useTranslation from '@/hooks/useTranslation';
import type { StudioDocument } from '../documentQueries';
import type { SaveState } from '../useDocumentAutosave';
import type { SidePanel } from './DesignedToolbar';
import SaveStatusChip from './SaveStatusChip';
import ShareButton from './ShareButton';
import { ICON_BUTTON, PRIMARY_BUTTON, TOOL_BUTTON, TOOL_BUTTON_ACTIVE } from './ui';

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
    onDownload: () => void;
    onOpenInStudio?: () => void;
    /** The reader: the owner shares the page from here (ShareButton). */
    currentUserId?: string | null;
}

export default function PageToolbar(props: PageToolbarProps) {
    const { t } = useTranslation();
    const { doc, isPanel, side } = props;
    const toggle = (panel: SidePanel) => props.onSide(side === panel ? null : panel);
    const cls = (on: boolean) => (on ? TOOL_BUTTON_ACTIVE : TOOL_BUTTON);
    // The saved name, for the field to show again after an empty or refused rename (a saved one remounts it).
    const savedName = useRef(doc.name);
    useEffect(() => { savedName.current = doc.name; }, [doc.name]);
    const rename = (input: HTMLInputElement) => {
        void Promise.resolve(props.onRename(input.value)).then(() => { if (input.value.trim() !== savedName.current) input.value = savedName.current; });
    };
    const backLabel = isPanel ? t('documents.close', 'Close') : t('documents.back', 'Back to Documents');
    return (
        // Two groups, as in DesignedToolbar: the name and its status, then the tools. When the row
        // runs out of room the tools move together onto a row of their own, never one button at a time.
        <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)]" data-testid="page-toolbar">
            <div className="flex items-center gap-2 flex-1 min-w-[14rem]">
            <button type="button" onClick={props.onLeave} className={ICON_BUTTON} aria-label={backLabel}>{isPanel ? <X size={17} /> : <ArrowLeft size={17} />}</button>
            <input key={doc.name} disabled={props.readOnly} defaultValue={doc.name} aria-label={t('documents.name', 'Document name')}
                onBlur={(e) => rename(e.currentTarget)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                className="flex-1 min-w-[8rem] bg-transparent text-sm font-semibold px-1.5 py-1 rounded outline-none focus:ring-1 focus:ring-[var(--accent-primary)] text-[var(--text-primary)]" />
            {props.live
                ? <CollabPresence handle={props.live} />
                : <SaveStatusChip state={props.save.state} lastSavedAt={props.save.lastSavedAt} onRetry={props.save.onRetry} onResolve={props.save.onResolve} />}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 ml-auto" data-testid="document-toolbar-tools">
            <button type="button" className={cls(side === 'outline')} aria-pressed={side === 'outline'} onClick={() => toggle('outline')} title={t('documents.outline.title', 'Outline')} data-testid="document-outline-toggle">
                <ListTree size={14} aria-hidden="true" /><span className="sr-only">{t('documents.outline.title', 'Outline')}</span>
            </button>
            <button type="button" className={TOOL_BUTTON} onClick={props.onFind} title={t('documents.find.label', 'Find in document')}>
                <Search size={14} aria-hidden="true" /><span className="sr-only">{t('documents.find.label', 'Find in document')}</span>
            </button>
            {(props.openSuggestions ?? 0) > 0 || side === 'suggestions' ? (
                <button type="button" className={cls(side === 'suggestions')} aria-pressed={side === 'suggestions'} onClick={() => toggle('suggestions')} data-testid="document-suggestions-toggle">
                    <Sparkles size={14} aria-hidden="true" />{t('suggestions.open_count', 'Suggestions ({count})', { count: props.openSuggestions ?? 0 })}
                </button>
            ) : null}
            {props.canComment && (
                <button type="button" className={cls(side === 'comments')} aria-pressed={side === 'comments'} onClick={() => toggle('comments')} data-testid="document-comments-toggle">
                    <MessageSquare size={14} aria-hidden="true" />{t('documents.comments', 'Comments')}
                </button>
            )}
            <button type="button" className={cls(side === 'history')} aria-pressed={side === 'history'} onClick={() => toggle('history')} data-testid="document-history-toggle">
                <History size={14} aria-hidden="true" />{t('documents.history', 'History')}
            </button>
            {isPanel && props.onOpenInStudio && (
                <button type="button" onClick={props.onOpenInStudio} className={ICON_BUTTON} aria-label={t('documents.open_in_studio', 'Open in Studio')} title={t('documents.open_in_studio', 'Open in Studio')}>
                    <Maximize2 size={15} />
                </button>
            )}
            <ShareButton doc={doc} currentUserId={props.currentUserId ?? null} />
            <button type="button" className={TOOL_BUTTON} onClick={props.onPrint} disabled={props.downloading} data-testid="document-print">
                <Printer size={14} aria-hidden="true" />{t('documents.print', 'Print')}
            </button>
            <button type="button" className={PRIMARY_BUTTON} onClick={props.onDownload} disabled={props.downloading} data-testid="document-download-pdf">
                {props.downloading ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Download size={14} aria-hidden="true" />}
                {t('documents.download_pdf', 'Download PDF')}
            </button>
            </div>
        </div>
    );
}
