/**
 * "From Documents": pick the page or deck Bee reads for this chat (the web's
 * DocumentPickerPopover). It goes with every turn as `sidePanelDocument`, and
 * the model reads only that one document.
 */

import React, { useEffect, useState } from 'react';

import { useTranslation } from '@/core/i18n';
import { sidePanelOf } from '@/features/chat/model/documentPick';
import type { SidePanelDocument } from '@/features/chat/model/types';
import { useStudioDocumentPages } from '@/features/studioDocuments';
import { EmptyState, ErrorState, ListRow, ListSkeleton, SearchField, Sheet } from '@/shared/ui';

/** What the search field waits for before the list is asked again. */
const SEARCH_WAIT_MS = 200;

export function DocumentPickerSheet({
    visible,
    onClose,
    onPick,
}: {
    visible: boolean;
    onClose: () => void;
    onPick: (doc: SidePanelDocument) => void;
}) {
    const t = useTranslation();
    const [search, setSearch] = useState('');
    const [term, setTerm] = useState('');
    useEffect(() => {
        const timer = setTimeout(() => setTerm(search.trim()), SEARCH_WAIT_MS);
        return () => clearTimeout(timer);
    }, [search]);
    const list = useStudioDocumentPages({ kind: 'document', family: null, place: 'all', query: term });
    // A real file of the library is asked about from Documents, not read beside the chat.
    const rows = (list.rows ?? []).filter((row) => row.docType !== 'file');

    return (
        <Sheet
            visible={visible}
            onClose={onClose}
            title={t('chat.documents_picker_title', 'Open a document')}
            subtitle={t('chat.documents_picker_hint', 'Bee only reads the document you open here.')}
            tall
        >
            <SearchField value={search} onChangeText={setSearch} placeholder={t('chat.documents_picker_search', 'Search documents')} />
            {list.isLoading ? (
                <ListSkeleton rows={4} />
            ) : list.isError ? (
                <ErrorState error={list.error} onRetry={() => void list.refetch()} />
            ) : rows.length === 0 ? (
                <EmptyState title={t('chat.documents_picker_empty', 'No documents yet.')} />
            ) : (
                rows.map((row) => (
                    <ListRow
                        key={row.id}
                        title={row.name}
                        subtitle={row.description || undefined}
                        onPress={() => {
                            onClose();
                            onPick(sidePanelOf(row));
                        }}
                    />
                ))
            )}
        </Sheet>
    );
}
