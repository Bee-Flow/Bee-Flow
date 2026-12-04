import { useQuery } from '@tanstack/react-query';
import { Loader2, Search } from 'lucide-react';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { apiClient } from '../api/client';
import useDebouncedValue from '../hooks/useDebouncedValue';
import useTranslation from '../hooks/useTranslation';
import { FileKindMark, MiddleName } from '../components/files/fileParts';
import { fileWhen } from '../components/chat/sources/fileRowParts';
import { notebookRef } from '../pages/documents/notebookRef';
import { familyOfRow, kindOfFamily } from '../pages/documents/overview/families';
import { fileKindLabel, useKindLabel } from '../pages/documents/overview/overviewWords';
import type { FileFacts } from '../api/libraryFilesApi';
import { useMenuAnchor } from '../components/chat/composerMenuContext';

/** A row of the library as the picker lists it: a Bee Flow document, or (`docType: 'file'`) a real file. */
export interface PickerDocument {
    id: string;
    name?: string;
    docType?: string;
    kind?: string;
    sourceCount?: number;
    updatedAt?: string;
    file?: Partial<FileFacts>;
}

interface Props {
    anchorRef: RefObject<HTMLElement | null>;
    open: boolean;
    onClose: () => void;
    onSelect: (id: string) => void;
    /** A real file picked (only offered with this): the chat takes it. Without it only Bee Flow documents are listed. */
    onPickFile?: (row: PickerDocument) => void;
    /** 'above': opens upwards from its parent's left edge (the chat composer's "+" menu). */
    placement?: 'below' | 'above';
}

/** What a row is and when it changed, in the words of the Documents page ("PowerPoint · today 10:13"). */
function useRowLine() {
    const { t, locale } = useTranslation();
    const kindLabel = useKindLabel();
    return (d: PickerDocument): string => {
        const kind = d.docType === 'file'
            ? fileKindLabel(familyOfRow({ docType: 'file', file: d.file }), t)
            : kindLabel({ docType: d.docType || '', kind: d.kind, sourceCount: d.sourceCount }).kind;
        return [kind, fileWhen(d.updatedAt, t, locale)].filter(Boolean).join(' · ');
    };
}

/**
 * Compact popover listing the person's Documents: beside the chat the same rows the Documents page lists (its real
 * files too, found by name, with the page's glyphs and words); in an agent's chat header only Bee Flow documents.
 * A Bee Flow document opens in the side panel (the AI reads only that one); a file goes to `onPickFile`.
 */
export default function DocumentPickerPopover({ anchorRef, open, onClose, onSelect, onPickFile, placement = 'below' }: Props) {
    const { t } = useTranslation();
    const popoverRef = useRef<HTMLDivElement>(null);
    const searchRef = useRef<HTMLInputElement>(null);
    const [search, setSearch] = useState('');
    const term = useDebouncedValue(search.trim(), 200);
    const withFiles = !!onPickFile;
    const lineOf = useRowLine();
    // Beside the composer's "+" menu the whole menu counts as inside, and choosing closes the menu as well.
    const { anchor, closeMenu } = useMenuAnchor(anchorRef);

    const list = useQuery<PickerDocument[], Error>({
        queryKey: ['chat-document-picker', withFiles, term],
        enabled: open,
        queryFn: async ({ signal }) => {
            const body = await apiClient.get<{ documents?: PickerDocument[] }>('/api/studio-documents', {
                signal,
                query: { kind: 'document', ...(withFiles ? { files: '1' } : {}), sort: 'updated', limit: 50, ...(term ? { query: term } : {}) },
            });
            return Array.isArray(body?.documents) ? body!.documents! : [];
        },
    });

    useEffect(() => {
        if (!open) return;
        searchRef.current?.focus();
        const onDoc = (e: MouseEvent) => {
            const target = e.target as Node;
            if (popoverRef.current?.contains(target)) return;
            if (anchor?.current?.contains(target)) return;
            onClose();
        };
        document.addEventListener('mousedown', onDoc);
        return () => document.removeEventListener('mousedown', onDoc);
    }, [open, onClose, anchor]);

    if (!open) return null;

    const choose = (id: string) => { onSelect(id); onClose(); closeMenu(); };
    // A notebook is listed as a document type, but its id is a notebook's: the
    // document panel would look it up as a document and find nothing. It is
    // handed over as `notebook/<id>`, the reference the Documents library uses
    // too (notebookRef); the side panel opens a notebook for it.
    const chooseRow = (d: PickerDocument) => {
        if (d.docType === 'file' && onPickFile) { onPickFile(d); onClose(); closeMenu(); return; }
        choose(d.docType === 'notebook' ? notebookRef(d.id) : d.id);
    };

    const items = list.data ?? [];

    return (
        <div
            ref={popoverRef}
            role="dialog"
            data-solid-popover
            aria-label={t('chat_state.add_document', 'From Documents')}
            onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}
            className={`absolute z-30 ${placement === 'above' ? 'left-0 bottom-full mb-2' : 'right-0 top-full mt-1'} w-[320px] max-w-[calc(100vw-32px)] rounded-xl border shadow-xl overflow-hidden bg-[var(--bg-primary)] border-[var(--border-default)]`}
        >
            <div className="px-3 py-2 border-b border-[var(--border-subtle)]">
                <div className="text-xs font-medium text-[var(--text-primary)]">
                    {t('chat_state.add_document', 'From Documents')}
                </div>
                <div className="text-[11px] text-[var(--text-tertiary)]">
                    {withFiles
                        ? t('chat.documents_picker_hint_files', 'What you pick opens beside the chat; a picture goes with your message.')
                        : t('chat.documents_picker_hint', 'Bee only reads the document you open here.')}
                </div>
            </div>
            <div className="px-2 py-2 border-b border-[var(--border-subtle)] flex items-center gap-2">
                <div className="relative flex-1">
                    <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]" />
                    <input
                        ref={searchRef}
                        type="text"
                        aria-label={t('documents_overview.search.label_name', 'Search by name')}
                        placeholder={t('documents_overview.search.label_name', 'Search by name')}
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        className="w-full pl-7 pr-2 py-1.5 text-xs rounded-lg border outline-none bg-[var(--bg-secondary)] text-[var(--text-primary)] border-[var(--border-subtle)]"
                    />
                </div>
            </div>
            <div className="max-h-[300px] overflow-y-auto">
                {list.isPending && (
                    <div className="py-6 flex items-center justify-center">
                        <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-primary)]" />
                    </div>
                )}
                {list.isError && (
                    <div role="alert" className="px-4 py-6 text-xs text-center text-[var(--text-tertiary)]">
                        {t('chat.documents_picker_error', 'Could not load your documents.')}
                    </div>
                )}
                {list.isSuccess && items.length === 0 && (
                    <div className="px-4 py-6 text-xs text-center text-[var(--text-tertiary)]">
                        {term
                            ? t('documents_overview.search.none', 'Nothing found for ‘{query}’.', { query: term })
                            : t('chat.documents_picker_empty', 'No documents yet.')}
                    </div>
                )}
                {items.map((d) => (
                    <button
                        key={d.id}
                        type="button"
                        onClick={() => chooseRow(d)}
                        className="w-full text-left px-3 py-2 flex items-center gap-2 hover:bg-[var(--bg-secondary)] transition-colors"
                    >
                        <FileKindMark kind={kindOfFamily(familyOfRow({ docType: d.docType || '', file: d.file }))} small inked />
                        <div className="flex-1 min-w-0">
                            <div className="text-xs font-medium text-[var(--text-primary)]" title={d.name}>
                                <MiddleName name={d.name || t('documents.untitled_page', 'Untitled page')} />
                            </div>
                            <div className="truncate text-[11px] text-[var(--text-tertiary)]">{lineOf(d)}</div>
                        </div>
                    </button>
                ))}
            </div>
        </div>
    );
}
