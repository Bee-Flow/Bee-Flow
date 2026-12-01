// The library's page header: one primary action that follows the tab, and the rest in a menu.

import { Archive, FileUp, FolderPlus, Plus, Stamp, Upload } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Menu } from '@/ui/Menu';
import { PageHeader } from '@/ui/PageHeader';
import type { LibraryTab } from './useLibrary';
import type { LibraryPageState } from './useLibraryPage';

export default function LibraryHeader({ p, tab, onHouseStyle, onNew, onImport, onImportFile, onNewFolder, importing }: {
    p: LibraryPageState; tab: LibraryTab; onHouseStyle?: () => void; onNew: () => void; onImport: () => void; onImportFile: () => void; onNewFolder: () => void; importing: boolean;
}) {
    const { t } = p;
    const more = [
        ...(tab === 'documents' ? [
            { id: 'new-folder', label: t('doc_redesign.library.new_folder', 'New folder'), icon: FolderPlus, onSelect: onNewFolder },
            { id: 'import-file', label: t('documents_library.import.menu', 'Import a Word or PDF file'), icon: FileUp, disabled: importing, onSelect: onImportFile },
            { id: 'archive', icon: Archive, onSelect: () => { p.f.setFolderId(undefined); p.f.setArchived(!p.f.archived); },
                label: p.f.archived ? t('documents_library.archive.leave', 'Back to documents') : t('documents_library.archive.show', 'Archived documents') },
        ] : []),
        { id: 'import', label: t('doc_redesign.library.import', 'Import a template file'), icon: Upload, disabled: importing, onSelect: onImport },
        ...(onHouseStyle ? [{ id: 'house-style', label: t('documents.style.button', 'House style'), icon: Stamp, onSelect: onHouseStyle }] : []),
    ];
    return (
        <PageHeader title={t('documents.title', 'Documents')}
            primary={(
                <Button variant="primary" size="sm" icon={Plus} onClick={onNew} data-testid="documents-new">
                    {p.f.kind === 'template' ? t('doc_redesign.templates.new', 'New template') : p.f.kind === 'section' ? t('doc_redesign.gallery.new_text_block', 'New text block') : t('documents.new_button', 'New document')}
                </Button>
            )}
            more={<Menu items={more} />} />
    );
}

/** What the list shows while it is the archive, and the way back. */
export function ArchiveHeading({ onLeave }: { onLeave: () => void }) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-wrap items-center gap-3" data-testid="documents-archive-heading">
            <h2 className="m-0 text-[length:var(--ui-text-lg)] font-semibold text-[var(--ui-text)]">{t('documents_library.archive.show', 'Archived documents')}</h2>
            <Button size="sm" variant="ghost" onClick={onLeave}>{t('documents_library.archive.leave', 'Back to documents')}</Button>
        </div>
    );
}
