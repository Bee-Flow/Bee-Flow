import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import SidebarFooter from './SidebarFooter';

/** Help and "Report a problem" are not in the profile menu: both are in Settings → Help (Tom, 2026-11-29). */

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
    it('leave the profile menu of a plain member to Settings, where Help is a section', async () => {
        render(<Harness />);
        await userEvent.click(screen.getByTestId('sidebar-profile'));
        expect(screen.getByTestId('profile-menu-settings')).toBeInTheDocument();
        expect(screen.queryByTestId('profile-menu-help')).not.toBeInTheDocument();
        expect(screen.queryByTestId('profile-menu-report-problem')).not.toBeInTheDocument();
    });
});
