import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import SidebarFooter from './SidebarFooter';

/** Help is in the profile menu; "Report a problem" is not: it is on the Help page. */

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

describe('SidebarFooter: Help and Report a problem', () => {
    it('offer a plain member Help, where a problem is reported', async () => {
        render(<Harness />);
        await userEvent.click(screen.getByTestId('sidebar-profile'));
        expect(screen.getByTestId('profile-menu-settings')).toBeInTheDocument();
        expect(screen.getByTestId('profile-menu-help')).toBeInTheDocument();
        expect(screen.queryByTestId('profile-menu-report-problem')).not.toBeInTheDocument();
    });
});
