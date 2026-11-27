import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import SidebarFooter from './SidebarFooter';

/** Every member finds "Report a problem" in the profile menu; it opens the report to their own administrator. */

const t = (key: string, fallback?: string) => fallback ?? key;

function Harness() {
    const profileRef = useRef<HTMLDivElement>(null);
    const [showProfileMenu, setShowProfileMenu] = useState(false);
    return (
        <SidebarFooter
            isOpen isMobile={false} user={{ id: 'u1', displayName: 'Mia' }} t={t} profileRef={profileRef}
            showProfileMenu={showProfileMenu} setShowProfileMenu={setShowProfileMenu} _simpleMode={false}
            currentPage="agents" showSettings={false} onNavigate={vi.fn()} onLogout={vi.fn()}
        />
    );
}

describe('SidebarFooter: Report a problem', () => {
    it('is in the profile menu of a plain member and opens the report, closing the menu', async () => {
        render(<Harness />);
        await userEvent.click(screen.getByTestId('sidebar-profile'));
        await userEvent.click(screen.getByTestId('profile-menu-report-problem'));
        expect(screen.queryByTestId('profile-menu')).not.toBeInTheDocument();
        expect(screen.getByTestId('report-problem-text')).toBeInTheDocument();
        // No conversation to add from the menu.
        expect(screen.queryByTestId('report-problem-attach')).not.toBeInTheDocument();
    });
});
