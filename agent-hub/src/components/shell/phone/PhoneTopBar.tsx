import type { ReactNode } from 'react';
import PhoneMenuButton from './PhoneMenuButton';
import PhoneSearchButton from '../../search/PhoneSearchButton';
import { usePhoneMenu } from './phoneMenuContext';

/**
 * The top bar of a phone screen that has none of its own: the menu button and
 * the screen's name, 56px high. Without it Agents and Cowork had no way back to
 * the rest of the app on a phone. On a desktop the child renders alone.
 */
export default function PhoneTopBar({ title, children }: { title: string; children: ReactNode }) {
    const openMenu = usePhoneMenu();
    if (!openMenu) return <>{children}</>;
    return (
        <div className="h-full flex flex-col min-h-0">
            <header className="flex items-center gap-2 h-14 px-3 flex-shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-primary)]" data-testid="phone-top-bar">
                <PhoneMenuButton />
                <h1 className="min-w-0 flex-1 truncate text-[15px] font-semibold text-[var(--text-primary)]">{title}</h1>
                <PhoneSearchButton />
            </header>
            <div className="flex-1 min-h-0 relative">{children}</div>
        </div>
    );
}
