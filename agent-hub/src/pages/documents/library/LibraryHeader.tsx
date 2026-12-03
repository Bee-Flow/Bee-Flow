// The library's page header: one primary action that follows the tab (on Documents the "New" menu), and the rest in a
// menu.

import type { ReactNode } from 'react';
import { FolderPlus, Plus, Stamp, Upload } from 'lucide-react';
import { Button } from '@/ui/Button';
import { Menu } from '@/ui/Menu';
import { PageHeader } from '@/ui/PageHeader';
import type { LibraryTab } from './useLibrary';
import type { LibraryPageState } from './useLibraryPage';

export default function LibraryHeader({ p, tab, onHouseStyle, onNew, onImport, onNewFolder, importing, newMenu }: {
    p: LibraryPageState; tab: LibraryTab; onHouseStyle?: () => void; onNew: () => void; onImport: () => void; onNewFolder: () => void; importing: boolean;
    /** The Documents tab's "New" menu, in place of the button. */
    newMenu?: ReactNode;
}) {
    const { t } = p;
    const more = [
        ...(tab === 'documents' ? [
            { id: 'new-folder', label: t('doc_redesign.library.new_folder', 'New folder'), icon: FolderPlus, onSelect: onNewFolder },
        ] : []),
        { id: 'import', label: t('doc_redesign.library.import', 'Import a template file'), icon: Upload, disabled: importing, onSelect: onImport },
        ...(onHouseStyle ? [{ id: 'house-style', label: t('documents.style.button', 'House style'), icon: Stamp, onSelect: onHouseStyle }] : []),
    ];
    return (
        <PageHeader title={t('documents.title', 'Documents')}
            primary={newMenu ?? (
                <Button variant="primary" size="sm" icon={Plus} onClick={onNew} data-testid="documents-new">
                    {/* On a phone the icon alone, so the page's title keeps its room; the words stay its name. */}
                    <span className="max-sm:sr-only">{p.f.kind === 'template' ? t('doc_redesign.templates.new', 'New template') : p.f.kind === 'section' ? t('doc_redesign.gallery.new_text_block', 'New text block') : t('documents.new_button', 'New document')}</span>
                </Button>
            )}
            more={<Menu items={more} />} />
    );
}
