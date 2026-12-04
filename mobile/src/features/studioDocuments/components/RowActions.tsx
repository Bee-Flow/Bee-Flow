/**
 * A library row's actions, as on the web: open, ask Bee about it, download it
 * (in the format it exports to; a file as itself), duplicate (which is also
 * how a template is used: the copy is a private document) and archive, which
 * asks first. A notebook is opened, asked about and nothing else here; a file
 * is not duplicated. Archiving keeps the versions an automation or an app
 * still references.
 */

import React from 'react';

import { describeError } from '@/core/api/errors';
import { useTranslation, type TranslateFn } from '@/core/i18n';
import { ActionMenu, useToast, type ActionMenuItem } from '@/shared/ui';

import { useDeleteStudioDocument, useDuplicateStudioDocument } from '../hooks/mutations';
import { useArchiveConfirm } from '../hooks/useArchiveConfirm';
import { useRowActs } from '../hooks/useRowActs';
import type { StudioDocumentRow } from '../model/types';

export interface RowActionsProps {
    row: StudioDocumentRow | null;
    onClose: () => void;
    onOpen: (row: StudioDocumentRow) => void;
}

interface Acts {
    open: () => void;
    askBee: () => void;
    download: (() => void) | null;
    duplicate: () => void;
    archive: () => void;
}

function itemsFor(t: TranslateFn, row: StudioDocumentRow, acts: Acts): ActionMenuItem[] {
    const notebook = row.docType === 'notebook';
    const file = row.docType === 'file';
    const items: (ActionMenuItem | null)[] = [
        { id: 'open', label: t('mobile.studio_documents.open', 'Open'), icon: 'FileText', onPress: acts.open },
        { id: 'ask', label: t('project_chat_hints.ask_ai', 'Ask Bee about this'), icon: 'Sparkles', onPress: acts.askBee },
        acts.download ? { id: 'download', label: t('chat_file_viewer.download', 'Download'), icon: 'Download', onPress: acts.download } : null,
        notebook || file ? null : { id: 'duplicate', label: t('mobile.studio_documents.duplicate', 'Duplicate / use template'), icon: 'Copy', onPress: acts.duplicate },
        notebook ? null : { id: 'archive', label: t('mobile.studio_documents.archive_document', 'Archive document'), icon: 'Trash2', destructive: true, onPress: acts.archive },
    ];
    return items.filter((item): item is ActionMenuItem => item !== null);
}

export function RowActions({ row, onClose, onOpen }: RowActionsProps) {
    const t = useTranslation();
    const confirmArchive = useArchiveConfirm();
    const { toast } = useToast();
    const rowActs = useRowActs();
    const onError = (error: Error) => toast(describeError(error).message, 'error');
    const duplicate = useDuplicateStudioDocument({
        onSuccess: (doc) => {
            if (doc) onOpen(doc);
        },
        onError,
    });
    const archive = useDeleteStudioDocument({
        onSuccess: () => toast(t('mobile.studio_documents.archived', 'Document archived'), 'success'),
        onError,
    });

    const askArchive = async (target: StudioDocumentRow) => {
        if (await confirmArchive(target.name)) archive.mutate(target.id);
    };
    const acts = (target: StudioDocumentRow): Acts => ({
        open: () => onOpen(target),
        askBee: () => rowActs.askBee(target),
        download: rowActs.canDownload(target) ? () => rowActs.download(target) : null,
        duplicate: () => duplicate.mutate({ id: target.id, kind: 'document' }),
        archive: () => void askArchive(target),
    });

    return <ActionMenu visible={row !== null} onClose={onClose} title={row?.name} items={row ? itemsFor(t, row, acts(row)) : []} />;
}
