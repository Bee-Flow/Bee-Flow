/**
 * The build screen's header on a phone: the name keeps its row, the state and
 * the autosave read under it, Go live waits for something to switch on and
 * asks first (what will happen, and for a new version whether it was tested), a
 * live automation asks before switching off, and only a refusal with findings
 * opens the findings.
 */

import { fireEvent, screen, waitFor } from '@testing-library/react-native';

import { ApiError, api } from '@/core/api/client';
import { MAIL_SORTER as DEF, MAIL_SORTER_ROW as row, releaseDrafts, renderBuild as mount, serveAutomation } from '@/features/flow-editor/screens/testing';

jest.setTimeout(30_000);

const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn() };
jest.mock('expo-router', () => jest.requireActual('@/shared/testing/screenMocks').focusedRouter(() => mockRouter));
jest.mock('@/core/auth/AuthProvider', () => ({ useAuth: jest.fn() }));
jest.mock('@/core/access/api', () => jest.requireActual('@/shared/testing/screenMocks').noAccess());
jest.mock('@/core/api/client', () => jest.requireActual('@/shared/testing/screenMocks').apiClient());

afterEach(releaseDrafts);

describe('BuildHeader', () => {
    it('says the state under the name, and keeps Ask AI in the toolbar', async () => {
        serveAutomation({ ...row, isDraft: true });
        await mount();
        expect(await screen.findByText('Mail sorter')).toBeTruthy();
        expect(screen.getByText(/^Draft/)).toBeTruthy();
        expect(screen.getByTestId('build-ask-ai')).toBeTruthy();
        expect(screen.getByTestId('build-status-action')).toBeTruthy();
    });

    it('offers nothing to switch on for a flow without steps', async () => {
        serveAutomation({ ...row, definition: { ...DEF, steps: [], edges: [] } });
        await mount();
        await screen.findByText('Mail sorter');
        expect(screen.getByTestId('build-status-action').props.accessibilityState).toMatchObject({ disabled: true });
    });

    it('asks before switching a live automation off', async () => {
        serveAutomation({ ...row, isActive: true });
        (api.post as jest.Mock).mockResolvedValue({ automation: { ...row, isActive: false }, warnings: [] });
        await mount();
        await screen.findByText('Mail sorter');
        await fireEvent.press(screen.getByTestId('build-status-action'));
        expect(await screen.findByText('Switch this automation off?')).toBeTruthy();
        expect(api.post).not.toHaveBeenCalled();
        await fireEvent.press(screen.getAllByText('Switch off').at(-1) as never);
        await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/automation/a1/deactivate', undefined, { retry: false }));
    });

    it('opens the findings only when the refusal came with some', async () => {
        serveAutomation(row);
        (api.post as jest.Mock).mockRejectedValueOnce(new ApiError('Offline', { status: 503 }));
        await mount();
        await screen.findByText('Mail sorter');
        await fireEvent.press(screen.getByTestId('build-status-action'));
        await fireEvent.press(await screen.findByTestId('golive-confirm'));
        await waitFor(() => expect(api.post).toHaveBeenCalled());
        expect(screen.queryByText('Nothing blocks going live')).toBeNull();
    });

    it('asks before switching a paused automation back on, and says that only the live version runs', async () => {
        serveAutomation({ ...row, isDraft: false, liveVersion: 3, neverLive: false, pendingChanges: 0 });
        (api.post as jest.Mock).mockResolvedValue({ automation: { ...row, isActive: true }, warnings: [] });
        await mount();
        await screen.findByText('Mail sorter');
        await fireEvent.press(screen.getByTestId('build-status-action'));
        expect(await screen.findByText('Switch this automation back on?')).toBeTruthy();
        expect(screen.getByTestId('golive-what').props.children).toBe('This switches the automation back on. Runs use v3, the live version.');
        // Nothing new goes live: no checklist, no tick.
        expect(screen.queryByTestId('golive-anyway')).toBeNull();
        expect(api.post).not.toHaveBeenCalled();
        await fireEvent.press(screen.getByTestId('golive-confirm'));
        await waitFor(() => expect((api.post as jest.Mock).mock.calls[0]?.[0]).toBe('/api/automation/a1/activate'));
    });

    it('on a first go-live of an untested flow, waits for "Make it live anyway"', async () => {
        serveAutomation({ ...row, isDraft: true, liveVersion: null, neverLive: true }, {
            '/api/automation/a1/readiness': { stepsComplete: { ok: true, issues: 0 }, lastTest: null, aiAct: { required: false, status: 'not_required' }, description: { ok: false } },
        });
        await mount();
        await screen.findByText('Mail sorter');
        await fireEvent.press(screen.getByTestId('build-status-action'));
        expect(await screen.findByText('Make v3 live?')).toBeTruthy();
        expect(screen.getByTestId('golive-what').props.children).toBe('This automation has never been live. This makes v3 live and switches it on.');
        expect(await screen.findByText('Not tested yet')).toBeTruthy();
        expect(screen.getByText('This automation has not been tested yet.')).toBeTruthy();
        expect(screen.getByTestId('golive-confirm').props.accessibilityState).toMatchObject({ disabled: true });
        await fireEvent.press(screen.getByText('Make it live anyway'));
        expect(screen.getByTestId('golive-confirm').props.accessibilityState).toMatchObject({ disabled: false });
        await fireEvent.press(screen.getByTestId('golive-cancel'));
        expect(api.post).not.toHaveBeenCalled();
    });

    it('keeps ⋯ before the automation exists, and its screens name their routes', async () => {
        serveAutomation(row);
        await mount();
        await screen.findByText('Mail sorter');
        await fireEvent.press(screen.getByTestId('build-more'));
        await fireEvent.press(await screen.findByText('Run history'));
        expect(mockRouter.push).toHaveBeenCalledWith('/automations/a1/runs');
    });
});
