// A template's menu, on its row, its card and over it on the right. "Make a document" first where it is not already the
// panel's own button; then "Edit the template itself"; then what the library offers
// for a template the reader may change (rename, a copy, share, its template file, archive), or for a Word template its
// own file and Delete. A built-in one has no menu: it is the same for everyone, and is made into a document on the right.

import { Download, FilePlus2, PencilLine, SquareArrowOutUpRight, Trash2 } from 'lucide-react';
import type { WordTemplate } from '@/api/queries/wordTemplates';
import useTranslation from '@/hooks/useTranslation';
import type { MenuItem } from '@/ui/Menu';
import { useDocumentMenu } from '../library/documentMenu';
import type { LibraryListProps } from '../library/LibraryList';
import type { TemplateItem } from './templateOutputs';
import type { TemplateActs } from './useTemplateUse';

export function useTemplateMenu({ list, acts, onEditWord }: { list: LibraryListProps; acts: TemplateActs; onEditWord: (template: WordTemplate) => void }) {
    const { t } = useTranslation();
    const documentMenu = useDocumentMenu();
    // It says it changes the template itself, not a document made from it.
    const editLabel = t('documents_templates.edit_template', 'Edit the template itself');
    return (item: TemplateItem, { withMake }: { withMake: boolean }): MenuItem[] => {
        // A built-in one has nothing but "Make a document", the button on the right: no menu for one item.
        if (item.source === 'builtin') return [];
        const head: MenuItem[] = withMake ? [{ id: 'make', label: t('documents_templates.make', 'Make a document'), icon: FilePlus2, disabled: acts.busy, onSelect: () => acts.make(item) }] : [];
        if (item.source === 'word') {
            const template = item.template;
            return [
                ...head,
                { id: 'edit', label: editLabel, icon: PencilLine, onSelect: () => onEditWord(template) },
                { id: 'download', label: t('documents_templates.download_original', 'Download the Word file'), icon: Download, onSelect: () => acts.download(template) },
                { id: 'delete', label: t('documents_templates.delete', 'Delete'), icon: Trash2, danger: true, onSelect: () => { void acts.askDelete(template); } },
            ];
        }
        const row = item.row;
        const mayEdit = !row.managed && (row.userId === list.currentUserId || list.orgAdmin === true);
        const edit: MenuItem = mayEdit
            ? { id: 'edit', label: editLabel, icon: PencilLine, onSelect: () => list.onOpen(row) }
            : { id: 'view', label: t('documents_templates.view_template', 'Open template'), icon: SquareArrowOutUpRight, onSelect: () => list.onOpen(row) };
        const library = documentMenu(row, { share: list.onShare, rename: list.onRename, copy: list.onDuplicate, exportFile: list.onExport, archive: list.onArchive }, {
            me: list.currentUserId, orgAdmin: list.orgAdmin, spreadsheets: list.spreadsheets, archived: list.archivedView, busy: list.busyId === row.id,
        });
        return [...head, edit, ...library];
    };
}

export type TemplateMenu = ReturnType<typeof useTemplateMenu>;
