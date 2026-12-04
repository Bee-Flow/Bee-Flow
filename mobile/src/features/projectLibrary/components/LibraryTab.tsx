/**
 * Library — everything a team project works with, in two parts that say how
 * they differ: Documents (what the team works on together) and Reference for
 * Bee (what Bee looks things up in). Show narrows it to one part.
 */

import React, { useState } from 'react';
import { type ViewStyle } from 'react-native';

import { describeError } from '@/core/api/errors';
import { useTranslation } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { BlockList, useUserRefresh, type Block } from '@/shared/patterns';
import { ActionMenu, Banner, FilterPills, ListSkeleton, SectionLabel, Text } from '@/shared/ui';

import { useDocumentsPart, type DocumentsInput } from './documentsPart';
import { FolderSheet } from './FolderSheet';
import { useReferencePart } from './referencePart';
import type { LibraryItem, LibraryRole } from '../model/types';

type Part = 'all' | 'documents' | 'reference';

export interface LibraryTabProps extends Omit<DocumentsInput, 'canEdit' | 'documents' | 'notebooks'> {
    role: LibraryRole;
    /** Null while the project's listing is read, or when a section could not be. */
    documents: DocumentsInput['documents'] | null;
    notebooks: LibraryItem[] | null;
    knowledgeBases: LibraryItem[] | null;
    loading: boolean;
    error: unknown;
    refetch: () => Promise<unknown>;
}

export function LibraryTab(props: LibraryTabProps) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const canEdit = props.role === 'owner' || props.role === 'editor';
    const [part, setPart] = useState<Part>('all');
    const docs = useDocumentsPart({ ...props, canEdit, documents: props.documents ?? [], notebooks: props.notebooks ?? [] });
    const reference = useReferencePart({ projectId: props.projectId, canEdit, knowledgeBases: props.knowledgeBases });
    const refresh = useUserRefresh(() => props.refetch());
    if (props.loading) return <ListSkeleton />;

    const head: Block = {
        key: 'show',
        gap: 'none',
        render: () => (
            <FilterPills<Part>
                accessibilityLabel={t('project_work.library.show', 'Show')}
                value={part}
                onChange={setPart}
                options={[
                    { value: 'all', label: t('project_work.library.show_all', 'All') },
                    { value: 'documents', label: t('project_work.library.documents_title', 'Documents') },
                    { value: 'reference', label: t('project_work.library.reference_title', 'Reference for Bee') },
                ]}
            />
        ),
    };
    const unread = props.error || props.documents === null
        ? [{ key: 'docs-unread', gap: 'inner' as const, render: () => <Banner tone="error">{props.error ? describeError(props.error).message : t('mobile.project_library.documents_unread', 'The documents of this project could not be read.')}</Banner> }]
        : [];
    const documents: Block[] = [
        { key: 'docs-title', gap: 'section', render: () => <SectionLabel label={t('project_work.library.documents_title', 'Documents')} /> },
        { key: 'docs-lead', gap: 'none', render: () => <Text variant="caption" tone="secondary">{canEdit ? t('project_work.library.documents_lead', 'What you work on together. Everyone in the project can open it.') : t('project_content.documents_viewer_note', 'You can read the documents in this project. Ask the owner for editor access to add or change them.')}</Text> },
        ...unread,
        ...docs.blocks,
    ];
    const ref: Block[] = [{ key: 'ref-title', gap: 'section', render: () => <SectionLabel label={t('project_work.library.reference_title', 'Reference for Bee')} /> }, ...reference];
    const blocks = [head, ...(part !== 'reference' ? documents : []), ...(part !== 'documents' ? ref : [])];
    const { naming, setNaming, moving, setMoving } = docs.menus;
    const saving = naming ? docs.actions.rename : docs.actions.create;

    return (
        <>
            <BlockList blocks={blocks} refreshing={refresh.refreshing} onRefresh={refresh.onRefresh} contentContainerStyle={styles.content} testID="project-library" />
            {naming !== undefined ? (
                <FolderSheet
                    folder={naming}
                    pending={saving.isPending}
                    error={saving.error}
                    onClose={() => setNaming(undefined)}
                    onSave={(name) => {
                        const done = { onSuccess: () => setNaming(undefined) };
                        if (naming) docs.actions.rename.mutate({ folderId: naming.id, name }, done);
                        else docs.actions.create.mutate(name, { onSuccess: (folder) => { setNaming(undefined); docs.select(folder.id); } });
                    }}
                />
            ) : null}
            <ActionMenu
                visible={moving !== null}
                onClose={() => setMoving(null)}
                title={t('mobile.project_library.move_title', 'Put in a folder')}
                items={[{ id: '', name: t('doc_folders.folders_all', 'All documents') }, ...docs.folders].map((f) => ({
                    id: f.id || 'top',
                    label: f.name,
                    selected: moving ? (docs.placements[moving.id] ?? '') === f.id : false,
                    onPress: () => moving && docs.actions.place.mutate({ documentId: moving.id, folderId: f.id || null }),
                }))}
            />
        </>
    );
}

const makeStyles = (theme: Theme) => ({
    content: { paddingHorizontal: theme.spacing.lg, paddingTop: theme.spacing.lg, paddingBottom: theme.spacing.xxxl } satisfies ViewStyle,
});
