import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';
import SignupStepPrivacy from './SignupStepPrivacy';
import { initialSignupData } from './loginShared';

function Step({ personal = false }: { personal?: boolean }) {
    const [data, setData] = useState(initialSignupData(''));
    return <SignupStepPrivacy embedded signupData={{ ...data, signupType: personal ? 'consumer' : 'new' }} setSignupData={setData} setError={vi.fn()} />;
}

describe('Privacy on signup', () => {
    it('explains who can enable an inactive organisation shield and labels both switches', async () => {
        const user = userEvent.setup();
        render(<Step />);
        const master = screen.getByRole('switch', { name: 'Privacy Shield' });
        expect(master).toBeChecked();
        const routing = screen.getByRole('switch', { name: /EU/i });
        await user.click(routing);
        expect(routing).toBeChecked();
        await user.click(master);
        expect(master).not.toBeChecked();
        expect(screen.queryByRole('switch', { name: /EU/i })).not.toBeInTheDocument();
        expect(screen.getByText(/organisation administrator can turn it on later/i)).toBeInTheDocument();
    });

    it('explains where messages are checked and keeps the personal settings link', async () => {
        const user = userEvent.setup();
        render(<Step personal />);
        expect(screen.getByText(/checks your message on the server/i)).toBeInTheDocument();
        expect(screen.queryByText(/before it leaves your device/i)).not.toBeInTheDocument();
        await user.click(screen.getByRole('switch', { name: 'Privacy Shield' }));
        expect(screen.getByText(/Settings → Account/)).toBeInTheDocument();
        expect(screen.queryByText(/server administrator/i)).not.toBeInTheDocument();
    });
});
