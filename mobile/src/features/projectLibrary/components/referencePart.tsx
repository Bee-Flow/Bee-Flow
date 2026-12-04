/**
 * Reference for Bee, the second part of the Library: what Bee looks things up
 * in and nobody edits here. The reference files (being read, ready, or could
 * not be read, and whether personal data in one was replaced), and the
 * knowledge bases linked to the project. An editor uploads a file and
 * deletes one after a confirmation; a viewer reads.
 */

import { useRouter } from 'expo-router';
import React from 'react';

import { describeError } from '@/core/api/errors';
import { useTranslation, type TranslateFn } from '@/core/i18n';
import { formatBytes } from '@/shared/lib/bytes';
import { cardRows, useConfirm, type Block } from '@/shared/patterns';
import { Banner, Button, Icon, IconButton, ListRow, SectionLabel, Text } from '@/shared/ui';

import { useFileActions } from '../hooks/mutations';
import { useProjectFiles } from '../hooks/queries';
import { pickReferenceFile } from '../model/pickFile';
import type { LibraryItem, ProjectFile } from '../model/types';

function fileLine(f: ProjectFile, t: TranslateFn): string {
    const state = f.status === 'processing' ? t('project_content.file_processing', 'Indexing…')
        : f.status === 'failed' ? f.statusReason || t('project_content.file_failed', 'Could not be read') : '';
    const redacted = f.redacted ? t('project_content.file_redacted', 'Personal data replaced') : '';
    return [state, redacted, f.size != null ? formatBytes(f.size) : ''].filter(Boolean).join(' · ');
}

export function useReferencePart({ projectId, canEdit, knowledgeBases }: { projectId: string; canEdit: boolean; knowledgeBases: LibraryItem[] | null }) {
    const t = useTranslation();
    const router = useRouter();
    const confirm = useConfirm();
    const files = useProjectFiles(projectId);
    const actions = useFileActions(projectId);
    const upload = async () => {
        const file = await pickReferenceFile();
        if (file) actions.upload.mutate(file);
    };
    const drop = async (f: ProjectFile) => {
        const ok = await confirm({ title: t('project_content.file_delete_title', 'Delete this file?'), message: t('project_content.file_delete_desc', '"{name}" is removed from the project, and chats stop answering from it.', { name: f.name }), confirmLabel: t('project_content.delete', 'Delete') });
        if (ok) actions.remove.mutate(f.id);
    };
    const list = files.data?.files ?? [];
    const failed = actions.upload.error ?? actions.remove.error;
    const fileBlocks: Block[] = files.isError
        ? [{ key: 'files-error', gap: 'inner', render: () => <Banner tone="error" action={<Button label={t('project_content.retry', 'Try again')} variant="secondary" size="sm" onPress={() => void files.refetch()} />}>{t('project_content.files_error', 'The files of this project could not be loaded.')}</Banner> }]
        : list.length > 0
            ? cardRows({
                key: 'files',
                rows: list,
                rowKey: (f) => f.id,
                render: (f) => (
                    <ListRow
                        title={f.name}
                        subtitle={fileLine(f, t) || undefined}
                        leading={<Icon name="FileText" size={18} />}
                        trailing={canEdit ? <IconButton icon={<Icon name="Trash2" size={16} />} accessibilityLabel={t('project_content.file_delete_named', 'Delete {name}', { name: f.name })} onPress={() => void drop(f)} /> : undefined}
                        testID={`library-file-${f.id}`}
                    />
                ),
            })
            : [{ key: 'files-empty', gap: 'inner', render: () => <Text variant="caption" tone="secondary">{files.isLoading ? t('project_content.files_loading', 'Loading files…') : t('documents_library.reference.empty', 'No reference files yet.')}</Text> }];
    const kbs = knowledgeBases ?? [];
    const blocks: Block[] = [
        { key: 'ref-desc', gap: 'none', render: () => <Text variant="caption" tone="secondary">{t('project_work.library.reference_desc', 'What Bee looks things up in. Nobody edits these here: a contract, a handbook, a knowledge base of your organisation.')}</Text> },
        ...(canEdit
            ? [{ key: 'ref-upload', gap: 'inner' as const, render: () => <Button label={t('documents_library.reference.upload', 'Upload reference files')} iconName="Upload" variant="secondary" size="sm" loading={actions.upload.isPending} onPress={() => void upload()} testID="library-upload" /> }]
            : [{ key: 'ref-viewer', gap: 'inner' as const, render: () => <Text variant="caption" tone="tertiary">{t('project_work.library.reference_viewer_note', 'You can see what Bee looks things up in. Editors and owners can change it.')}</Text> }]),
        ...(failed ? [{ key: 'ref-failed', gap: 'inner' as const, render: () => <Banner tone="error">{describeError(failed).message}</Banner> }] : []),
        { key: 'files-label', gap: 'section', render: () => <SectionLabel label={t('documents_library.reference.title', 'Reference files')} /> },
        ...fileBlocks,
        ...(kbs.length > 0
            ? [
                { key: 'kbs-label', gap: 'section' as const, render: () => <SectionLabel label={t('knowledge.title', 'Knowledge bases')} /> },
                ...cardRows({ key: 'kbs', rows: kbs, rowKey: (kb) => kb.id, render: (kb) => <ListRow title={kb.name} subtitle={kb.description || undefined} leading={<Icon name="BookOpen" size={18} />} onPress={() => router.push(`/knowledge/${encodeURIComponent(kb.id)}`)} chevron /> }),
            ]
            : []),
    ];
    return blocks;
}
