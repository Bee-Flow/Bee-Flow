import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { withQueryClient } from '@/test/queryWrapper';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import OwnershipReview from './OwnershipReview';

afterEach(() => vi.unstubAllGlobals());

it('keeps the directory out of a log reader’s launcher', () => {
    const calls = stubRecordingFetch(() => jsonResponse({}));
    render(<OwnershipReview viewer={{ permissions: ['manage_automations'] }} />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(calls).toHaveLength(0);
});

it('opens an assigned workflow or the matching Solution stage settings for a disabled account', async () => {
    const user = userEvent.setup();
    const calls = stubRecordingFetch(({ url }) => {
        const query = new URL(url, 'https://example.test').searchParams;
        if (!query.has('ownerId')) return jsonResponse({ rows: [{ id: 'old', name: 'Kim', active: false }], more: false });
        if (query.get('ownerId') !== 'old') return jsonResponse({}, 404);
        if (query.get('page') === '1') return jsonResponse({ rows: [
            { id: 'reusable', kind: 'block', title: 'Validate' },
        ], more: false });
        return jsonResponse({ rows: [
            { id: 'a1', enabled: true, kind: 'automation', title: 'Send' },
            { id: 'p1', enabled: false, kind: 'stage', title: 'Invoicing', solutionId: 's1', stage: 'prd', ownsStage: true, runsAs: false },
            { id: 'p2', enabled: true, kind: 'stage', title: 'Invoicing', solutionId: 's1', stage: 'uat', ownsStage: false, runsAs: true },
        ], more: true });
    });
    render(withQueryClient(<OwnershipReview viewer={{ orgRole: 'org_admin' }} />));
    expect(calls).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Review ownership' }));
    const dialog = within(screen.getByRole('dialog'));
    await user.click(await dialog.findByRole('button', { name: /Kim.*Disabled/ }));
    const workflow = await dialog.findByRole('link', { name: /Send/ });
    expect(workflow).toHaveAttribute('href', '/app/studio/automations/a1?view=settings');
    expect(dialog.getByRole('link', { name: /Invoicing · PRD.*Owns the stage/ }))
        .toHaveAttribute('href', '/app/studio/solutions/s1?stage=prd&tab=settings');
    expect(dialog.getByRole('link', { name: /Invoicing · UAT.*Runs under this account/ }))
        .toHaveAttribute('href', '/app/studio/solutions/s1?stage=uat&tab=settings');
    await user.click(dialog.getByRole('button', { name: 'Next' }));
    expect(await dialog.findByRole('link', { name: /Validate/ }))
        .toHaveAttribute('href', '/app/studio/automations/steps/reusable?view=settings');
    await user.click(dialog.getByRole('button', { name: 'All owners' }));
    expect(await dialog.findByRole('searchbox')).toBeVisible();
    expect(calls.every(call => call.method === 'GET')).toBe(true);
});

it('handles expired admin access and an empty directory as distinct outcomes', async () => {
    const user = userEvent.setup();
    let allowed = false;
    stubRecordingFetch(() => allowed ? jsonResponse({ rows: [], more: false }) : jsonResponse({ code: 'automation_forbidden' }, 403));
    render(withQueryClient(<OwnershipReview viewer={{ permissions: ['org_admin'] }} />));
    await user.click(screen.getByRole('button', { name: 'Review ownership' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Check your organisation permissions');
    expect(screen.queryByText('No matching owners found.')).not.toBeInTheDocument();
    allowed = true;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No matching owners found.')).toHaveAttribute('role', 'status');
});
