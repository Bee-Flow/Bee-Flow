import { useCallback, useState, type ReactNode } from 'react';
import { Search } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { IconButton } from '@/ui/IconButton';
import { PhoneBarContext, useShellSearch } from '@/ui/shellChrome';
import PhoneMenuButton from './PhoneMenuButton';
import { usePhoneMenu } from './phoneMenuContext';

/**
 * The top bar of a phone screen that has none of its own: the menu button,
 * the screen's name and the search, 56px high. Without it Agents and Cowork
 * had no way back to the rest of the app on a phone. A page that renders a
 * PageHeader (which is the top bar on a phone) reports it, and this bar
 * steps aside, so a phone never shows two bars. On a desktop the child
 * renders alone.
 */
export default function PhoneTopBar({ title, children }: { title: string; children: ReactNode }) {
    const openMenu = usePhoneMenu();
    const [pageHasHeader, setPageHasHeader] = useState(false);
    const report = useCallback((has: boolean) => setPageHasHeader(has), []);
    if (!openMenu) return <>{children}</>;
    return (
        <PhoneBarContext.Provider value={report}>
            <div className="h-full flex flex-col min-h-0">
                {!pageHasHeader && (
                    <header className="flex items-center gap-2 h-14 px-3 flex-shrink-0 border-b border-[var(--ui-border)] bg-[var(--ui-bg-surface)]" data-testid="phone-top-bar">
                        <PhoneMenuButton />
                        <h1 className="min-w-0 flex-1 truncate text-[15px] font-semibold text-[var(--ui-text)]">{title}</h1>
                        <PhoneSearchButton />
                    </header>
                )}
                <div className="flex-1 min-h-0 relative">{children}</div>
            </div>
        </PhoneBarContext.Provider>
    );
}

/** The magnifier of a phone top bar: the one search. */
export function PhoneSearchButton() {
    const { t } = useTranslation();
    const openSearch = useShellSearch();
    if (!openSearch) return null;
    return <IconButton icon={Search} label={t('shell.search', 'Search')} onClick={openSearch} data-testid="phone-search-button" />;
}
