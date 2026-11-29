import type { ReactNode } from 'react';
import { canSeeApps, canSeeForms, canSeeWebpages, toolboxTabs, type ToolboxTab } from '@/authedApp/appsAccess';
import { useEntitlements } from '@/components/licensing/EntitlementsContext';
import { useLicenseContext } from '@/components/licensing/LicenseContext';
import { useTranslation } from '@/hooks/useTranslation';
import { PageHeader } from '@/ui/PageHeader';
import { LibraryPage } from '@/ui/PageTemplates';

/**
 * Apps (the Toolbox until 2026-11-29): what other people made to be used, one
 * section per page: the published applications, the forms and the webpages
 * (only to open; making and changing is Studio's). The sidebar's Apps side
 * lists the sections; each keeps its own address (/app/apps, /app/forms,
 * /app/toolbox/webpages). The page is headed by its section; the directory
 * below carries no title of its own.
 */
export type { ToolboxTab };

/**
 * The directory in the list column of every place (ui/PageTemplates, 1280),
 * without its side padding: a directory pads itself by 16 px, and 16 more on a
 * laptop put its toolbar under the title.
 */
const DIRECTORY = 'mx-auto w-full max-w-[var(--ui-page-width)] min-h-0 flex-1 md:px-4';

type User = Parameters<typeof canSeeForms>[0]['user'];

/** The Toolbox tabs this person has: one answer for the page, its landing address and the sidebar row. */
export function useToolboxTabs(user: User, hasPermission: (permission: string) => boolean): ToolboxTab[] {
    const { hasFeature } = useLicenseContext();
    const { can } = useEntitlements();
    return toolboxTabs({
        apps: canSeeApps({ can, hasPermission }),
        forms: canSeeForms({ user, hasLicenseFeature: hasFeature, hasPermission }),
        webpages: canSeeWebpages({ can, hasLicenseFeature: hasFeature }),
    });
}

interface ToolboxPlaceProps {
    tab: ToolboxTab;
    user: User;
    hasPermission: (permission: string) => boolean;
    onNavigate: (page: ToolboxTab) => void;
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
    // No tabs (Tom, 2026-11-29: things were shown twice): the sidebar's Apps side lists the sections, the page is one.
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
