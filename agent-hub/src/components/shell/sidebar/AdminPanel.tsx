import type { ReactNode } from 'react';
import { AdminMenuSlot } from './AdminMenuSlot';
import { PanelHeader, SidebarActions } from './SidebarChrome';
import { workspaceLabel } from './ShellRail';

type Translate = (key: string, fallback?: string) => string;

/**
 * The sidebar's panel on an admin page: the box of the Chat and Studio panels (260 px, the app's tone, the edge), so
 * switching sides moves nothing. The header with the collapse control and the switch, Search as a row (as in Studio:
 * no New chat here), the admin menu in the middle (the dashboard puts it in the slot, AdminMenuSlot), and the
 * account and the bell at the foot.
 */
export default function AdminPanel({ t, sides, isMobile, onCollapse, onOpenSearch, footer }: {
    t: Translate;
    /** The switch (ShellRail's WorkspaceSwitch), handed over by the sidebar. */
    sides: ReactNode;
    isMobile?: boolean;
    onCollapse?: (() => void) | null;
    onOpenSearch?: (() => void) | null;
    /** The account and the bell (the sidebar's, handed over). */
    footer?: ReactNode;
}) {
    return (
        <div
            className="flex h-full w-[260px] max-w-[75vw] flex-shrink-0 flex-col border-r border-[var(--ui-border)] bg-[var(--ui-bg-app)]"
            data-testid="admin-rail"
            data-surface="subtle"
            data-static
        >
            <PanelHeader t={t} title={workspaceLabel(t, 'admin')} sides={sides} isMobile={isMobile} onCollapse={onCollapse} />
            <SidebarActions t={t} isOpen onNewChat={null} onOpenSearch={onOpenSearch} />
            <div className="custom-scrollbar min-h-0 flex-1 overflow-y-auto px-2 pb-2 pt-1" data-testid="admin-rail-menu">
                <AdminMenuSlot />
            </div>
            {footer}
        </div>
    );
}
