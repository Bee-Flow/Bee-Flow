import { Ellipsis, LayoutGrid } from 'lucide-react';
import AppIcon from '@/components/icons/AppIcon';
import useTranslation from '@/hooks/useTranslation';
import type { NavScreen } from './navModel';

interface BottomNavProps {
    screens: NavScreen[];
    screenId?: string;
    onPick: (id: string) => void;
    onMore: () => void;
    open: boolean;
    hasLinks: boolean;
}

/** Use the same ordered, role-filtered screens as the drawer. Keep the current
 * screen accessible in the overflow without moving the four primary targets. */
export default function BottomNav({ screens, screenId, onPick, onMore, open, hasLinks }: BottomNavProps) {
    const { t } = useTranslation();
    const visible = screens.slice(0, 4);
    const more = screens.length > visible.length || hasLinks;
    const activeInMore = screens.slice(4).some(s => s.id === screenId);
    return (
        <nav className="app-menu-bottom" aria-label={t('studio_apps_runtime.nav.app_screens', 'App screens')}>
            {visible.map(screen => (
                <button key={screen.id} type="button" className="app-nav-item"
                    onClick={() => onPick(screen.id)} aria-current={screen.id === screenId ? 'page' : undefined}>
                    {screen.icon ? <AppIcon name={screen.icon} className="size-5" /> : <LayoutGrid size={20} aria-hidden />}
                    <span className="truncate max-w-full">{screen.name}</span>
                </button>
            ))}
            {more && (
                <button type="button" onClick={onMore} className="app-nav-item"
                    aria-haspopup="dialog" aria-expanded={open} data-active={activeInMore || undefined}>
                    <Ellipsis size={20} aria-hidden />
                    <span className="truncate max-w-full">{t('studio_menu.more', 'More')}</span>
                </button>
            )}
        </nav>
    );
}
