// What the Templates tab does with a template: "Use" starts the flow of its kind (a library template is copied into
// a new document and opened, a built-in one starts a document, a Word template opens its form), a new PDF or
// PowerPoint template is made and opened in its editor, and a Word template's own file is downloaded or deleted.

import { useState } from 'react';
import { downloadWordTemplateFile, useDeleteWordTemplate, type WordTemplate } from '@/api/queries/wordTemplates';
import useConfirm from '@/components/shared/useConfirm';
import useTranslation from '@/hooks/useTranslation';
import type { LibraryRow, Starter, StudioDocument } from '../documentQueries';
import type { LibraryListProps } from '../library/LibraryList';
import { useLibraryActions } from '../library/useLibrary';
import { useTemplateCopy } from '../library/useTemplateCopy';
import type { TemplateItem } from './templateOutputs';

/** A document the server made, as the row the library opens. */
const rowOf = (doc: StudioDocument, userId: string | null): LibraryRow => ({ id: doc.id, name: doc.name, docType: doc.docType, userId: userId || '' });

/** Save bytes the browser received under a name. */
function save(blob: Blob, fileName: string): void {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function useTemplateUse({ list, locale, onUseStarter }: { list: LibraryListProps; locale: string; onUseStarter: (starter: Starter) => void }) {
    const { t } = useTranslation();
    const copy = useTemplateCopy();
    const { create } = useLibraryActions();
    const remove = useDeleteWordTemplate();
    const { confirm, confirmDialog } = useConfirm();
    const [filling, setFilling] = useState<WordTemplate | null>(null);
    const [failure, setFailure] = useState<string | null>(null);
    const failed = (e: unknown) => setFailure(e instanceof Error ? e.message : String(e));

    const use = (item: TemplateItem) => {
        setFailure(null);
        if (item.source === 'word') { setFilling(item.template); return; }
        if (item.source === 'builtin') { onUseStarter(item.starter); return; }
        copy.mutateAsync({ template: { id: item.row.id, name: item.row.name, docType: item.row.docType } })
            .then((doc) => list.onOpen({ ...item.row, ...rowOf(doc, list.currentUserId), kind: 'document' }), failed);
    };

    const start = (output: 'pdf' | 'pptx') => {
        setFailure(null);
        const input = output === 'pptx'
            ? { name: t('documents_templates.new.untitled_pptx', 'Untitled presentation template'), docType: 'presentation', bodyHtml: '', css: '', kind: 'template' as const, locale }
            : { name: t('documents_templates.new.untitled_pdf', 'Untitled template'), kind: 'template' as const, locale };
        return create.mutateAsync(input).then((doc) => list.onOpen(rowOf(doc, list.currentUserId)), failed);
    };

    const download = (template: WordTemplate) => {
        downloadWordTemplateFile(template).then((file) => { if (file) save(file.blob, file.fileName); }, failed);
    };

    const askDelete = async (template: WordTemplate) => {
        const ok = await confirm({
            title: t('documents_templates.delete_title', 'Delete “{name}”?', { name: template.name }),
            description: t('documents_templates.delete_text', 'The template and its Word file are removed. Files you filled in with it stay where they are.'),
            confirmLabel: t('documents_templates.delete', 'Delete'),
            destructive: true,
        });
        if (ok) remove.mutate(template.id, { onError: failed });
    };

    return {
        use, start, download, askDelete, filling, closeFill: () => setFilling(null), failure, clearFailure: () => setFailure(null),
        busy: copy.isPending || create.isPending, confirmDialog,
    };
}
