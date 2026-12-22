import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PhonePrivacyCompliance } from './PhonePrivacyCompliance';

const callbacks = {
    onBack: vi.fn(),
    onChange: vi.fn(),
    ShieldEditor: ({ orgId }: { orgId: string }) => <div>Shield for {orgId}</div>,
};

describe('the organisation on the phone privacy page', () => {
    it('names the organisation once and keeps the editor on its own target when only Shield is available', () => {
        render(<PhonePrivacyCompliance {...callbacks} active="privacy" shieldOrg="org-a" organisation="Meridian" compliance={false}>
            Compliance content
        </PhonePrivacyCompliance>);
        expect(screen.getByText('Meridian').closest('[data-policy-org]')).toContainElement(screen.getByText('Shield for org-a'));
        expect(screen.getByRole('heading', { name: 'Privacy Shield' })).toBeVisible();
        expect(screen.queryByRole('tablist')).toBeNull();
        expect(screen.queryByText('Compliance content')).toBeNull();
    });

    it('leaves the organisation label to the editor when the outer page has no name', () => {
        render(<PhonePrivacyCompliance {...callbacks} active="privacy" shieldOrg="org-b" compliance>
            Compliance content
        </PhonePrivacyCompliance>);
        const editor = screen.getByRole('tabpanel', { name: 'Privacy Shield' });
        expect(editor).toHaveTextContent('Shield for org-b');
        expect(editor.closest('[data-policy-org]')).toBeNull();
    });

    it('does not open a stale Shield link after access is removed', () => {
        const { rerender } = render(<PhonePrivacyCompliance {...callbacks} active="privacy" shieldOrg={null} compliance>
            Compliance content
        </PhonePrivacyCompliance>);
        expect(screen.queryByText(/Shield for/)).toBeNull();
        expect(screen.queryByText('Compliance content')).toBeNull();
        rerender(<PhonePrivacyCompliance {...callbacks} active="org_compliance" shieldOrg={null} compliance>
            Compliance content
        </PhonePrivacyCompliance>);
        expect(screen.getByText('Compliance content')).toBeVisible();
        expect(screen.queryByRole('tablist')).toBeNull();
    });
});
