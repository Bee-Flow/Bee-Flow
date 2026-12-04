// INTERIM: the dashboard's own column around the admin menu, until the shell
// integration puts the menu in the hub sidebar's panel (contract 2.1). This
// whole file is the piece that integration replaces: AdminDashboard renders the
// page through it, and nothing else uses it.
//   lg and up   a 260 px column on --ui-bg-app with a small header (the way
//               back and the dashboard's name) above the menu, the page beside it;
//   narrower    a slim bar that names the page on screen and opens the same
//               menu as a drawer from the left, so the page keeps the width.

import { ArrowLeft, ChevronDown, Menu } from 'lucide-react';
import { useState, type MouseEventHandler, type ReactNode } from 'react';
import Modal from '@/components/shared/Modal';
import { useTranslation } from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_MD } from '@/ui/cx';
import { IconButton } from '@/ui/IconButton';

interface AdminInterimChromeProps {
    /** The menu; `afterSelect` closes the drawer once a row is chosen. */
    renderMenu: (afterSelect: () => void) => ReactNode;
    /** The name of the page on screen, on the narrow bar. */
    currentLabel: string;
    onBack?: MouseEventHandler<HTMLButtonElement>;
    children: ReactNode;
}

function ColumnHeader({ onBack }: { onBack?: MouseEventHandler<HTMLButtonElement> }) {
    const { t } = useTranslation();
    return (
        <div className="flex h-[var(--ui-height-header)] shrink-0 items-center gap-1 px-2">
            {onBack && <IconButton icon={ArrowLeft} label={t('admin.back_to_chat', 'Back to chat')} onClick={onBack} size="sm" />}
            <span className={cx('min-w-0 flex-1 truncate px-1 font-medium text-[var(--ui-text)]', TEXT_MD)}>{t('admin.dashboard_title', 'Admin Dashboard')}</span>
        </div>
    );
}

/** The menu in a column on the app's tone: the column at lg and up, and the drawer's content. */
function MenuColumn({ onBack, inDrawer, children }: { onBack?: MouseEventHandler<HTMLButtonElement>; inDrawer?: boolean; children: ReactNode }) {
    return (
        <div
            className={cx('flex h-full shrink-0 flex-col bg-[var(--ui-bg-app)]', inDrawer ? 'w-full' : 'hidden w-[260px] lg:flex')}
            data-testid={inDrawer ? 'admin-rail-drawer' : 'admin-rail'}
        >
            <ColumnHeader onBack={onBack} />
            <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">{children}</div>
        </div>
    );
}

function NarrowBar({ onBack, currentLabel, drawerOpen, onOpen }: { onBack?: MouseEventHandler<HTMLButtonElement>; currentLabel: string; drawerOpen: boolean; onOpen: () => void }) {
    const { t } = useTranslation();
    const sections = t('admin.nav_sections', 'Admin sections');
    return (
        <div className="flex h-12 shrink-0 items-center gap-1 bg-[var(--ui-bg-app)] px-2 lg:hidden" data-testid="admin-topbar">
            {onBack && <IconButton icon={ArrowLeft} label={t('admin.back_to_chat', 'Back to chat')} onClick={onBack} />}
            <button
                type="button"
                onClick={onOpen}
                aria-haspopup="dialog"
                aria-expanded={drawerOpen}
                aria-label={`${sections}: ${currentLabel}`}
                className={cx('flex min-w-0 flex-1 items-center gap-2 rounded-[var(--ui-radius-md)] px-2 py-1.5 text-left transition-colors hover:bg-[var(--ui-bg-hover)]', FOCUS_RING)}
            >
                <Menu className="size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />
                <span className={cx('min-w-0 truncate font-medium text-[var(--ui-text)]', TEXT_MD)}>{currentLabel}</span>
                <ChevronDown className="size-4 shrink-0 text-[var(--ui-text-subtle)]" aria-hidden="true" />
            </button>
        </div>
    );
}

export default function AdminInterimChrome({ renderMenu, currentLabel, onBack, children }: AdminInterimChromeProps) {
    const { t } = useTranslation();
    const [drawerOpen, setDrawerOpen] = useState(false);
    const close = () => setDrawerOpen(false);
    return (
        <div className="flex h-full bg-[var(--ui-bg-surface)]">
            <MenuColumn onBack={onBack}>{renderMenu(() => {})}</MenuColumn>
            <div className="flex min-w-0 flex-1 flex-col">
                <NarrowBar onBack={onBack} currentLabel={currentLabel} drawerOpen={drawerOpen} onOpen={() => setDrawerOpen(true)} />
                <div className="relative min-h-0 flex-1">{children}</div>
            </div>
            <Modal open={drawerOpen} onClose={close} placement="left" variant="bare" size="auto" className="w-72 max-w-[85vw] overflow-hidden" label={t('admin.nav_sections', 'Admin sections')}>
                <MenuColumn onBack={onBack} inDrawer>{renderMenu(close)}</MenuColumn>
            </Modal>
        </div>
    );
}
