// The bar of a spreadsheet: the one editor bar (EditorBar) with the same five
// controls as a page or a designed document. Edit opens the regular chat with
// the sheet beside it; Download holds Excel and CSV; the three-dot menu holds rename,
// filing and, beside a chat, the full screen. The sheet's own tools (formula
// bar, chart) are a row under it, in SpreadsheetEditor.

import { FileDown, FileSpreadsheet, Maximize2 } from 'lucide-react';
import type React from 'react';
import useTranslation from '@/hooks/useTranslation';
import type { StudioDocument } from '../documentQueries';
import EditorBar, { type EditorMenuItem } from '../editor/EditorBar';
import { useEditorShare, useFilingItem, useProjectItem, useRenameItem } from '../editor/editorBarParts';

export interface SheetBarProps {
    initial: StudioDocument;
    name: string;
    isPanel: boolean;
    readOnly: boolean;
    ready: boolean;
    currentUserId: string | null;
    status: React.ReactNode;
    onLeave: () => void;
    onRename: (name: string) => void;
    /** Edit: the regular chat with this sheet beside it (absent beside a chat). */
    onEdit?: () => void;
    downloading: boolean;
    onDownload: (format: 'xlsx' | 'csv') => void;
    onOpenInStudio?: () => void;
}

export default function SheetBar(props: SheetBarProps) {
    const { t } = useTranslation();
    const { initial, readOnly, ready, downloading } = props;
    const filing = useFilingItem({ ...initial, name: props.name }, props.currentUserId, { isPanel: props.isPanel, onLeave: props.onLeave });
    const share = useEditorShare({ ...initial, name: props.name }, props.currentUserId, filing.open);
    const rename = useRenameItem(props.name, !readOnly, props.onRename);
    const downloads: EditorMenuItem[] = [
        { id: 'xlsx', label: t('spreadsheet.download_xlsx', 'Download Excel'), icon: FileSpreadsheet, disabled: downloading || !ready, onSelect: () => props.onDownload('xlsx') },
        { id: 'csv', label: t('spreadsheet.download_csv', 'Download CSV'), icon: FileDown, disabled: downloading || !ready, onSelect: () => props.onDownload('csv') },
    ];
    const more: EditorMenuItem[] = [
        ...(rename.item ? [rename.item] : []),
        ...filing.items,
        ...useProjectItem(initial.projectId, props.isPanel),
        ...(props.onOpenInStudio ? [{ id: 'full-screen', label: t('doc_redesign.menu.full_screen', 'Open full screen'), icon: Maximize2, onSelect: props.onOpenInStudio }] : []),
    ];
    return (
        <div className="shrink-0" data-testid="sheet-bar">
            <EditorBar name={props.name} onRename={readOnly ? undefined : props.onRename} isPanel={props.isPanel} onLeave={props.onLeave} status={props.status} {...share.bar}
                onEdit={props.onEdit} downloads={downloads} more={more} />
            {share.dialog}
            {rename.dialog}
            {filing.dialog}
        </div>
    );
}
