/**
 * Documents, the first part of the Library: what the team works on together.
 * Its documents and notebooks by name, the folders the members share (a
 * folder holds documents only, so an open folder lists no notebooks), and
 * for an editor: a new folder, renaming or deleting the open one, and
 * holding a document to put it in a folder. A document opens in its editor.
 */

import { useRouter } from 'expo-router';
import React, { useState } from 'react';

import { describeError } from '@/core/api/errors';
import { formatDate, useTranslation, type TranslateFn } from '@/core/i18n';
import { cardRows, useConfirm, type Block } from '@/shared/patterns';
import { Banner, Button, Icon, ListRow, SearchField, Text } from '@/shared/ui';

import { FolderChips } from './FolderChips';
import { useFolderActions } from '../hooks/mutations';
import { useDocumentFolders } from '../hooks/queries';
import { folderView, nameMatches } from '../model/folders';
import type { DocumentFolder, LibraryDocument, LibraryItem } from '../model/types';

export interface DocumentsInput {
    projectId: string;
    canEdit: boolean;
    meId: string | undefined;
    documents: LibraryDocument[];
    notebooks: LibraryItem[];
    /** A member's name, or '' for someone the project does not know. */
    nameOf: (userId: string | null) => string;
}

type Row = { kind: 'document'; doc: LibraryDocument } | { kind: 'notebook'; nb: LibraryItem };

function docLine(d: LibraryDocument, input: DocumentsInput, t: TranslateFn): string {
    const edited = !d.updatedBy || d.updatedBy === d.userId ? ''
        : d.updatedBy === input.meId ? t('project_reach.edited_by_you', 'edited by you')
            : input.nameOf(d.updatedBy) ? t('documents.library.edited_by', 'edited by {name}', { name: input.nameOf(d.updatedBy) }) : '';
    return [input.nameOf(d.userId), edited, formatDate(d.updatedAt || d.createdAt)].filter(Boolean).join(' · ');
}

export interface FolderMenus {
    /** A new folder (null) or the folder to rename. */
    naming: DocumentFolder | null | undefined;
    setNaming: (folder: DocumentFolder | null | undefined) => void;
    /** The document being put in a folder. */
    moving: LibraryDocument | null;
    setMoving: (doc: LibraryDocument | null) => void;
}

export function useDocumentsPart(input: DocumentsInput) {
    const t = useTranslation();
    const router = useRouter();
    const confirm = useConfirm();
    const folders = useDocumentFolders(input.projectId);
    const actions = useFolderActions(input.projectId);
    const [search, setSearch] = useState('');
    const [selected, setSelected] = useState<string | null>(null);
    const [naming, setNaming] = useState<DocumentFolder | null | undefined>(undefined);
    const [moving, setMoving] = useState<LibraryDocument | null>(null);
    const list = folders.data?.folders ?? [];
    const placements = folders.data?.placements ?? {};
    const view = folderView(input.documents, placements, list, selected);
    const open = list.find((f) => f.id === view.current) ?? null;
    const rows: Row[] = [
        ...view.shown.filter((d) => nameMatches(d.name, search)).map((doc) => ({ kind: 'document' as const, doc })),
        ...(view.current ? [] : input.notebooks.filter((n) => nameMatches(n.name, search)).map((nb) => ({ kind: 'notebook' as const, nb }))),
    ];
    const dropFolder = async (folder: DocumentFolder) => {
        const ok = await confirm({ title: t('doc_folders.folder_delete', 'Delete folder {name}', { name: folder.name }), message: t('mobile.project_library.folder_delete_desc', 'Its documents go back to All documents. Nothing is deleted but the folder.'), confirmLabel: t('project_content.delete', 'Delete') });
        if (ok) actions.remove.mutate(folder.id, { onSuccess: () => setSelected(null) });
    };
    const failed = actions.remove.error ?? actions.place.error;
    const renderRow = (row: Row) =>
        row.kind === 'document' ? (
            <ListRow title={row.doc.name || t('documents.untitled', 'Untitled document')} subtitle={docLine(row.doc, input, t) || undefined} leading={<Icon name="FileText" size={18} />} onPress={() => router.push(`/documents/${encodeURIComponent(row.doc.id)}`)} onLongPress={input.canEdit && list.length > 0 ? () => setMoving(row.doc) : undefined} testID={`library-doc-${row.doc.id}`} />
        ) : (
            <ListRow title={row.nb.name || t('documents.notebook.untitled', 'Untitled notebook')} subtitle={input.nameOf(row.nb.userId) || undefined} leading={<Icon name="NotebookPen" size={18} />} onPress={() => router.push(`/notebooks/${encodeURIComponent(row.nb.id)}`)} testID={`library-notebook-${row.nb.id}`} />
        );
    const blocks: Block[] = [
        { key: 'docs-search', gap: 'inner', render: () => <SearchField value={search} onChangeText={setSearch} placeholder={t('documents_overview.search.label_name', 'Search by name')} /> },
        ...(input.documents.length > 0 || list.length > 0 ? [{ key: 'docs-folders', gap: 'inner' as const, render: () => <FolderChips folders={list} counts={view.counts} total={input.documents.length} current={view.current} canEdit={input.canEdit} onSelect={setSelected} onNew={() => setNaming(null)} /> }] : []),
        ...(open && input.canEdit ? [{ key: 'docs-folder-edit', gap: 'inner' as const, render: () => (
            <Button label={t('doc_folders.folder_rename', 'Rename folder {name}', { name: open.name })} variant="ghost" size="sm" iconName="PenLine" onPress={() => setNaming(open)} />
        ) }, { key: 'docs-folder-drop', gap: 'none' as const, render: () => (
            <Button label={t('doc_folders.folder_delete', 'Delete folder {name}', { name: open.name })} variant="ghost" size="sm" iconName="Trash2" onPress={() => void dropFolder(open)} testID="folder-delete" />
        ) }] : []),
        ...(failed ? [{ key: 'docs-failed', gap: 'inner' as const, render: () => <Banner tone="error">{describeError(failed).message}</Banner> }] : []),
        ...(rows.length > 0
            ? cardRows({ key: 'docs', rows, rowKey: (row) => (row.kind === 'document' ? `d:${row.doc.id}` : `n:${row.nb.id}`), render: renderRow })
            : [{ key: 'docs-empty', gap: 'inner' as const, render: () => <Text variant="caption" tone="secondary">{search.trim() ? t('project_content.no_matches', 'Nothing matches your search.') : t('mobile.project_library.documents_empty', 'No documents in this project yet.')}</Text> }]),
    ];
    const menus: FolderMenus = { naming, setNaming, moving, setMoving };
    return { blocks, menus, folders: list, placements, actions, select: setSelected };
}
