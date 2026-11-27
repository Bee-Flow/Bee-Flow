import type React from 'react';
import PhoneMenuButton from '@/components/shell/phone/PhoneMenuButton';

/**
 * A page header with the phone's menu button in front of it: every phone
 * screen opens the sidebar from its top bar, and PageHeader has no slot before
 * the title. On a desktop (or outside the hub) the button draws nothing.
 */
export default function PhoneHeader({ children }: { children: React.ReactNode }) {
    return (
        <div className="flex shrink-0 items-stretch bg-[var(--ui-bg-app)]">
            <div className="flex items-center border-b border-[var(--ui-border)] pl-2 empty:hidden md:hidden"><PhoneMenuButton /></div>
            {children}
        </div>
    );
}
