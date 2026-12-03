// The text blocks of the Templates tab (a chip of the tab, templates/TemplatesByOutput): one line on what a text block
// is, then the library's own list or cards of them, in the layout the tab's toolbar chose. The reader's own carry a
// box for filing several at once (the page's bulk bar).

import useTranslation from '@/hooks/useTranslation';
import LibraryList, { type LibraryListProps } from './LibraryList';

export default function TextBlocksView({ list, layout = 'grid' }: { list: LibraryListProps; layout?: 'grid' | 'list' }) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-4" data-testid="documents-text-blocks">
            <p className="m-0 text-[length:var(--ui-text-sm)] text-[var(--ui-text-muted)]" data-testid="text-blocks-what">
                {t('doc_redesign.text_blocks_what', 'A text block is a piece you reuse inside documents and templates: a signature, an address block, a standard clause.')}
            </p>
            <LibraryList {...list} view="section" layout={layout} />
        </div>
    );
}
