import type { ReactNode } from 'react';
import { AdminMenuSlot, AdminMenuSlotProvider } from '@/components/shell/sidebar/AdminMenuSlot';

/**
 * The dashboard as the hub hosts it, without the hub: the slot the sidebar's admin panel holds (in a stand-in of the
 * panel, `admin-rail`) and the context that hands it to the dashboard, which puts its menu there.
 */
export function withAdminMenuSlot(node: ReactNode, afterSelect?: () => void) {
    return (
        <AdminMenuSlotProvider afterSelect={afterSelect}>
            <div data-testid="admin-rail"><AdminMenuSlot /></div>
            {node}
        </AdminMenuSlotProvider>
    );
}
