import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FileText } from 'lucide-react';
import { MAIN_ID } from '@/ui/SkipLink';
import NavRow from './NavRow';

/** A page chosen in the menu with the keyboard: the focus goes on to the page's heading, not back to the menu. */
function Shell() {
    const [page, setPage] = useState('Chat');
    return (
        <>
            <nav aria-label="Menu">
                <NavRow item={{ key: 'documents', label: 'Documents', icon: FileText, onClick: () => setPage('Documents') }} isOpen isMobile={false}
                    flyout={null} openFlyout={() => undefined} hoverFlyout={() => undefined} closeFlyout={() => undefined}
                    scheduleFlyoutClose={() => undefined} renderFlyoutRow={() => null} />
            </nav>
            <main id={MAIN_ID} tabIndex={-1}><h1 key={page}>{page}</h1></main>
        </>
    );
}

describe('NavRow', () => {
    it('with the keyboard: the new page\'s heading gets the focus', async () => {
        const user = userEvent.setup();
        render(<Shell />);
        screen.getByRole('button', { name: 'Documents' }).focus();
        await user.keyboard('{Enter}');
        await waitFor(() => expect(screen.getByRole('heading', { name: 'Documents' })).toHaveFocus());
    });

    it('with the pointer: the focus stays where the click put it', async () => {
        const user = userEvent.setup();
        render(<Shell />);
        await user.click(screen.getByRole('button', { name: 'Documents' }));
        await new Promise((done) => { setTimeout(done, 50); });
        expect(screen.getByRole('heading', { name: 'Documents' })).not.toHaveFocus();
    });
});
