/**
 * An opened reference file shows the text the AI reads. When the privacy policy replaced personal data in it, the
 * view says so, or the placeholders in the text would look like damage.
 */
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { withQueryClient } from '@/test/queryWrapper';
import { FileContent } from './ProjectDiscovery';

function open(file: Record<string, unknown>, content = 'Call [phonenumber_1] on weekdays.') {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ file, content, available: !!content }), { status: 200, headers: { 'Content-Type': 'application/json' } })));
    render(withQueryClient(<FileContent projectId="p1" fileId="f1" onClose={() => {}} />));
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('FileContent', () => {
    it('says that personal data was replaced, above the text with the placeholders', async () => {
        open({ name: 'terms.txt', status: 'ready', redacted: true });
        expect(await screen.findByTestId('file-redacted-note')).toHaveTextContent('Personal data in this file was replaced by placeholders before it was stored');
        expect(screen.getByText('Call [phonenumber_1] on weekdays.')).toBeInTheDocument();
    });

    it('says nothing of the kind for a file that was stored as it came', async () => {
        open({ name: 'plan.txt', status: 'ready', redacted: false }, 'The plan.');
        expect(await screen.findByText('The plan.')).toBeInTheDocument();
        expect(screen.queryByTestId('file-redacted-note')).toBeNull();
    });
});
