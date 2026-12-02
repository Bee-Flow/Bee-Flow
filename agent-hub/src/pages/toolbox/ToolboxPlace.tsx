import type { ReactNode } from 'react';
import type { ToolboxTab } from '@/authedApp/appsAccess';
import { useTranslation } from '@/hooks/useTranslation';
import { PageHeader } from '@/ui/PageHeader';
import { LibraryPage } from '@/ui/PageTemplates';

/**
 * One directory behind More: what other people made to be used (the published applications, the forms, the
 * webpages; only to open, making and changing is Studio's), each at its own address and headed by its own name.
 * The directory below carries no title of its own.
 */
export type { ToolboxTab };

/**
 * The directory in the list column of every place (ui/PageTemplates, 1280),
 * without its side padding: a directory pads itself by 16 px, and 16 more on a
 * laptop put its toolbar under the title.
 */
const DIRECTORY = 'mx-auto w-full max-w-[var(--ui-page-width)] min-h-0 flex-1 md:px-4';

interface ToolboxPlaceProps {
    tab: ToolboxTab;
    children: ReactNode;
    /**
     * A tab that is a plain library (the webpages) hands its toolbar here and
     * the place is the standard Library page: header, tabs, toolbar, grid.
     * The apps and forms directories bring their own toolbar and scroll.
     */
    library?: { toolbar?: ReactNode };
}

export default function ToolboxPlace({ tab, children, library }: ToolboxPlaceProps) {
    const { t } = useTranslation();
    const label: Record<ToolboxTab, string> = {
        apps: t('toolbox.tab.apps', 'Applications'),
        forms: t('toolbox.tab.forms', 'Forms'),
        webpages: t('toolbox.tab.webpages', 'Webpages'),
    };
    const header = <PageHeader title={label[tab]} />;
    if (library) {
        return (
            <LibraryPage header={header} toolbar={library.toolbar}>
                <div data-testid="toolbox-place">{children}</div>
            </LibraryPage>
        );
    }
    return (
        <div className="flex h-full min-h-0 flex-col bg-[var(--ui-bg-surface)] [--ui-page-width:1280px]" data-testid="toolbox-place">
            {header}
            <div className={DIRECTORY}>{children}</div>
        </div>
    );
}
