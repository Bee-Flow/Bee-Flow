// A library row's menu in the overview: the one document menu (documentMenu.ts) as it is everywhere, with Download
// in the format the row exports to (a text as Word, a sheet as Excel, a presentation as PowerPoint, a designed
// document as PDF) before Archive. A notebook and anything in the archive have no download here.
import { Download } from 'lucide-react';
import { downloadSheetXlsx } from '@/api/sheetApi';
import toast from '@/components/shared/Toast';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import type { MenuItem } from '@/ui/Menu';
import { downloadDocx, downloadPdf, downloadPptx } from '../documentsApi';
import type { LibraryRow } from '../documentQueries';
import { useDocumentMenu, type DocumentActs, type DocumentRights } from '../library/documentMenu';

interface Export { label: string; run: () => Promise<unknown> }

/** What a row downloads as, or null when it has no export here. */
function exportOf(row: LibraryRow, t: TranslateFn): Export | null {
    if (row.kind === 'template' || row.kind === 'section' || row.archived) return null;
    switch (row.docType) {
        case 'notebook': return null;
        case 'page': return { label: t('documents_overview.menu.download_word', 'Download as Word'), run: () => downloadDocx(row.id, row.name) };
        case 'spreadsheet': return { label: t('documents_overview.menu.download_excel', 'Download as Excel'), run: () => downloadSheetXlsx(row.id, row.name) };
        case 'presentation': return { label: t('documents_overview.menu.download_powerpoint', 'Download as PowerPoint'), run: () => downloadPptx(row.id, row.name, null) };
        default: return { label: t('documents_overview.menu.download_pdf', 'Download as PDF'), run: () => downloadPdf(row.id, row.name, null) };
    }
}

export function useRowMenu() {
    const { t } = useTranslation();
    const menu = useDocumentMenu();
    return (row: LibraryRow, acts: DocumentActs<LibraryRow>, rights: DocumentRights): MenuItem[] => {
        const items = menu(row, acts, rights);
        const exported = rights.archived ? null : exportOf(row, t);
        if (!exported) return items;
        const download: MenuItem = {
            id: 'download', label: exported.label, icon: Download,
            onSelect: () => { exported.run().catch(() => toast.error(t('documents_overview.menu.download_failed', 'The file could not be made. Try again.'))); },
        };
        const at = items.findIndex((i) => i.id === 'archive');
        return at < 0 ? [...items, download] : [...items.slice(0, at), download, ...items.slice(at)];
    };
}
