// The library's page header: one primary action that follows the tab (on Documents the "New" menu, which also makes a
// folder), and a menu beside it only where something is left for it: importing a template file on the Templates tab,
// the house style in Studio; and "Learn" (the Learning Center's lessons and examples about documents) where the plan has it.

import type { ReactNode } from 'react';
import { Plus, Stamp, Upload } from 'lucide-react';
import { useLearnHelp, withLearnItem } from '@/components/onboarding/learnHelp/useLearnHelp';
import { Button } from '@/ui/Button';
import { Menu } from '@/ui/Menu';
import { PageHeader } from '@/ui/PageHeader';
import type { LibraryTab } from './useLibrary';
import type { LibraryPageState } from './useLibraryPage';

export default function LibraryHeader({ p, tab, onHouseStyle, onNew, onImport, importing, newMenu, onHome }: {
    p: LibraryPageState; tab: LibraryTab; onHouseStyle?: () => void; onNew: () => void; onImport: () => void; importing: boolean;
    /** The title back to the whole list of documents. */
    onHome?: () => void;
    /** The Documents tab's "New" menu, in place of the button. */
    newMenu?: ReactNode;
}) {
    const { t } = p;
    const learn = useLearnHelp('documents');
    const more = withLearnItem([
        ...(tab === 'templates' ? [{ id: 'import', label: t('doc_redesign.library.import', 'Import a template file'), icon: Upload, disabled: importing, onSelect: onImport }] : []),
        ...(onHouseStyle ? [{ id: 'house-style', label: t('documents.style.button', 'House style'), icon: Stamp, onSelect: onHouseStyle }] : []),
    ], learn.item);
    return (
        <>
            <PageHeader title={t('documents.title', 'Documents')} onTitleClick={onHome} titleHint={onHome ? t('documents.back_home', 'Back to all documents') : undefined}
                primary={newMenu ?? (
                    <Button variant="primary" size="sm" icon={Plus} onClick={onNew} data-testid="documents-new">
                        {/* On a phone the icon alone, so the page's title keeps its room; the words stay its name. */}
                        <span className="max-sm:sr-only">{p.f.kind === 'template' ? t('doc_redesign.templates.new', 'New template') : p.f.kind === 'section' ? t('doc_redesign.gallery.new_text_block', 'New text block') : t('documents.new_button', 'New document')}</span>
                    </Button>
                )}
                more={more.length ? <Menu items={more} /> : undefined} />
            {learn.panel}
        </>
    );
}
