import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import toast from '@/components/shared/Toast';
import { inCodeEditor, serveCode, stopServing } from '../code/codeEditor.testkit';
import type { GoLiveLine, GoLiveView } from '../tests/goLiveApi';
import PublishModal from './PublishModal';

/**
 * Publishing over failing tests (server: appStudio/goLive/judge.mts, the line tests_red): the box
 * says what ticking it does, with how many tests fail; Publish waits for it; once published the
 * toast says the app went live although tests fail.
 */

const APP = { id: 'app_red1', name: 'Orders', isPublished: true, sharedGroups: [] };
const RED: GoLiveLine = {
    key: 'tests_red', code: 'tests_red', need: 'ack', text: 'Tests that fail (1): Approve. Open Tests to see why.',
    msg: { key: 'studio_golive.tests_failed_named', values: { names: ['Approve'], count: 1 } },
};
const VIEW: GoLiveView = {
    outcome: 'needs_ack', sentence: 'One line needs your acknowledgement.',
    policy: { policy: 'warn', source: 'default', defaultPolicy: 'warn', orgMinimum: null, appPolicy: null },
    exempt: false, lines: [RED], missingAcks: ['tests_red'], missingReasons: [], fingerprint: 'fp', impact: { changes: [], typeChanges: [] }, round: null, tests: [],
};

afterEach(() => { stopServing(); vi.restoreAllMocks(); });

describe('PublishModal: publishing over failing tests', () => {
    it('the box says how many tests fail, Publish waits for it, and the toast says the app went live although a test fails', async () => {
        const published: unknown[] = [];
        serveCode((req) => {
            if (req.url.includes('/publish')) { published.push(req.body); return { body: { isPublished: true, sharedGroups: [], publishedVersion: 5 } }; }
            return { body: {} };
        }, undefined, (req) => (req.url.split('?')[0].endsWith('/golive') ? { body: VIEW } : null));
        const said = vi.spyOn(toast, 'success');
        const onPublished = vi.fn();
        render(inCodeEditor(<PublishModal open app={APP} onFlush={async () => ({ ok: true })} onClose={() => {}} onPublished={onPublished} />));
        const box = await screen.findByRole('checkbox', { name: 'Publish anyway, although 1 test fails' });
        expect(screen.getByRole('button', { name: 'Publish' })).toBeDisabled();
        await userEvent.click(box);
        await waitFor(() => expect(screen.getByRole('button', { name: 'Publish' })).toBeEnabled());
        await userEvent.click(screen.getByRole('button', { name: 'Publish' }));
        await waitFor(() => expect(onPublished).toHaveBeenCalledTimes(1));
        expect(said).toHaveBeenCalledWith('The app is published, although 1 test fails.');
        expect(JSON.stringify(published[0])).toContain('tests_red');
    });
});
