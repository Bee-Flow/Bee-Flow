import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The editor shell is built by a separate module (heavy, own chunk); the
// section only relies on its { app, onClose, onAppUpdated } contract.
vi.mock('./editor/AppEditorShell', async () => {
    const { useAppPlace } = await import('./editor/appPlace');
    const Shell = ({ app, initialView, onClose, onAppUpdated }: { app?: { name?: string }; initialView?: string | null; onClose?: () => void; onAppUpdated: (app: unknown) => void }) => {
        const place = useAppPlace();
        return (
        <div data-testid="editor-shell">
            <span>editing:{app?.name}</span>
            <span>view:{initialView || 'canvas'}</span>
            <span>tab:{place.initialDataTab || 'none'}</span>
            <button type="button" onClick={() => { place.reportView('data'); place.reportDataTab('models'); }}>go-models</button>
            <button type="button" onClick={() => place.reportView('edit')}>go-canvas</button>
            <button type="button" onClick={onClose}>close-editor</button>
            <button type="button" onClick={() => onAppUpdated({ ...app, name: 'Updated name' })}>
                rename-from-editor
            </button>
        </div>
        );
    };
    return { default: Shell };
});

vi.mock('./studioAppsApi', () => {
    const studioAppsApi = {
        listAccessible: vi.fn(),
        listMine: vi.fn(),
        listTemplates: vi.fn(),
        createApp: vi.fn(),
        getApp: vi.fn(),
        updateApp: vi.fn(),
        deleteApp: vi.fn(),
    };
    return { studioAppsApi, default: studioAppsApi };
});

import AppStudioSection from './index';
import { studioAppsApi } from './studioAppsApi';
import { collabApi } from './collab/collabApi';
import { asMock } from '@/test/mocks';
import toast from '@/components/shared/Toast';

const notFound = () => Object.assign(new Error('App not found'), { status: 404 });

const APP_ROW = {
    id: 'app-1',
    userId: 'u1',
    name: 'My tracker',
    description: 'Owned by me',
    icon: 'Rocket',
    accentColor: '#0F766E',
    isPublished: false,
    updatedAt: '2026-07-01T10:00:00.000Z',
};

beforeEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
    vi.spyOn(collabApi, 'getDraft').mockRejectedValue(notFound());
    asMock(studioAppsApi.listAccessible).mockResolvedValue({ apps: [APP_ROW] });
    asMock(studioAppsApi.listMine).mockResolvedValue({ apps: [APP_ROW] });
    asMock(studioAppsApi.getApp).mockResolvedValue({
        app: { ...APP_ROW, definition: { schemaVersion: 1 } },
        readOnly: false,
    });
});

describe('AppStudioSection', () => {
    it('opens a deep-linked app on its data model when the link asks for it (studio/apps/<id>/data)', async () => {
        render(<AppStudioSection initialAppId="app-1" initialAppView="data" />);
        expect(await screen.findByText('view:data')).toBeInTheDocument();
    });

    it('opens a deep-linked app on the Data subtab and the view the address names, so a reload lands where the person was', async () => {
        const first = render(<AppStudioSection initialAppId="app-1" initialAppView="data" initialAppTab="models" />);
        expect(await screen.findByText('view:data')).toBeInTheDocument();
        expect(screen.getByText('tab:models')).toBeInTheDocument();
        first.unmount();
        render(<AppStudioSection initialAppId="app-1" initialAppView="logic" />);
        expect(await screen.findByText('view:logic')).toBeInTheDocument();
    });

    it('moving between views and Data subtabs keeps the address up to date, without a history entry per click', async () => {
        const onNavigate = vi.fn();
        render(<AppStudioSection initialAppId="app-1" onNavigate={onNavigate} />);
        const user = userEvent.setup();
        await user.click(await screen.findByRole('button', { name: 'go-models' }));
        expect(onNavigate).toHaveBeenLastCalledWith('studio/apps/app-1/data/models', { replace: true });
        await user.click(screen.getByRole('button', { name: 'go-canvas' }));
        expect(onNavigate).toHaveBeenLastCalledWith('studio/apps/app-1', { replace: true });
    });

    it('opens a deep-linked app on the canvas otherwise', async () => {
        render(<AppStudioSection initialAppId="app-1" initialAppView="nonsense" />);
        expect(await screen.findByText('view:canvas')).toBeInTheDocument();
    });

    it('shows the list, then opens the editor on card click and reports editing', async () => {
        const user = userEvent.setup();
        const onNavigate = vi.fn();
        const onEditingChange = vi.fn();
        const { rerender } = render(
            <AppStudioSection onNavigate={onNavigate} onEditingChange={onEditingChange} />,
        );

        // Landing view: the gallery, not the editor.
        expect(await screen.findByText('My tracker')).toBeInTheDocument();
        expect(screen.queryByTestId('editor-shell')).not.toBeInTheDocument();
        expect(onEditingChange).toHaveBeenLastCalledWith(false);

        await user.click(screen.getByText('My tracker'));

        expect(await screen.findByTestId('editor-shell')).toBeInTheDocument();
        expect(screen.getByText('editing:My tracker')).toBeInTheDocument();
        // Full row is refetched so the editor gets the definition too.
        expect(studioAppsApi.getApp).toHaveBeenCalledWith('app-1');
        // waitFor, not a bare expect: findByTestId resolves the moment the
        // shell is in the DOM, but onEditingChange(true) is fired from an
        // effect that flushes a beat later. Under load that beat lands after
        // this line and the run goes red on a component that behaved
        // correctly. The other two cases in this file (the deep-link test and
        // the close-editor test) already wrap the identical assertion; this
        // one was the odd man out.
        await waitFor(() => expect(onEditingChange).toHaveBeenLastCalledWith(true));
        expect(onNavigate).toHaveBeenCalledWith('studio/apps/app-1');
        rerender(<AppStudioSection initialAppId="app-1" onNavigate={onNavigate} onEditingChange={onEditingChange} />);
        expect(studioAppsApi.getApp).toHaveBeenCalledTimes(1);
    });

    it('auto-opens the editor for initialAppId (deep link)', async () => {
        const onEditingChange = vi.fn();
        render(
            <AppStudioSection initialAppId="app-1" onEditingChange={onEditingChange} />,
        );

        expect(await screen.findByTestId('editor-shell')).toBeInTheDocument();
        expect(studioAppsApi.getApp).toHaveBeenCalledWith('app-1');
        await waitFor(() => expect(onEditingChange).toHaveBeenLastCalledWith(true));
    });

    it('closing the editor returns to the list and reports editing=false', async () => {
        const user = userEvent.setup();
        const onNavigate = vi.fn();
        const onEditingChange = vi.fn();
        render(
            <AppStudioSection
                initialAppId="app-1"
                onNavigate={onNavigate}
                onEditingChange={onEditingChange}
            />,
        );
        await screen.findByTestId('editor-shell');

        await user.click(screen.getByRole('button', { name: 'close-editor' }));

        expect(await screen.findByText('My tracker')).toBeInTheDocument();
        expect(screen.queryByTestId('editor-shell')).not.toBeInTheDocument();
        expect(onNavigate).toHaveBeenLastCalledWith('studio/apps');
        await waitFor(() => expect(onEditingChange).toHaveBeenLastCalledWith(false));
    });

    it('keeps the open app row in sync when the editor reports onAppUpdated', async () => {
        const user = userEvent.setup();
        render(<AppStudioSection initialAppId="app-1" />);
        await screen.findByTestId('editor-shell');

        await user.click(screen.getByRole('button', { name: 'rename-from-editor' }));
        expect(await screen.findByText('editing:Updated name')).toBeInTheDocument();
    });

    it('a builder opens an app that is not published: GET /:id knows them and says they build it', async () => {
        asMock(studioAppsApi.getApp).mockResolvedValue({ app: { id: 'app-1', name: 'Their tracker', isPublished: false, buildRole: 'builder', definition: { schemaVersion: 1 } } });
        render(<AppStudioSection initialAppId="app-1" />);
        expect(await screen.findByText('editing:Their tracker')).toBeInTheDocument();
        expect(studioAppsApi.getApp).toHaveBeenCalledWith('app-1');
    });

    it('surfaces a friendly error and stays on the list when the app cannot be opened', async () => {
        asMock(studioAppsApi.getApp).mockRejectedValue(notFound());
        const onEditingChange = vi.fn();
        render(<AppStudioSection initialAppId="nope" onEditingChange={onEditingChange} />);

        expect(await screen.findByText('My tracker')).toBeInTheDocument();
        expect(screen.queryByTestId('editor-shell')).not.toBeInTheDocument();
        expect(onEditingChange).not.toHaveBeenCalledWith(true);
    });

    it('says in plain words that the app could not be opened, never the request error itself', async () => {
        const toastError = vi.spyOn(toast, 'error');
        asMock(studioAppsApi.getApp).mockRejectedValue(new TypeError('Failed to fetch'));
        vi.spyOn(collabApi, 'getDraft').mockRejectedValue(new TypeError('Failed to fetch'));
        render(<AppStudioSection initialAppId="app-1" />);
        await waitFor(() => expect(toastError).toHaveBeenCalled());
        expect(toastError.mock.calls[0][0]).toBe('Could not open the app.');
    });

    it('someone the app is only published to gets the app to use, never an empty editor', async () => {
        const toastInfo = vi.spyOn(toast, 'info');
        asMock(studioAppsApi.getApp).mockResolvedValue({ app: { id: 'app-1', name: 'Their tracker', isPublished: true }, readOnly: true, noLongerBuilds: true });
        const onNavigate = vi.fn();
        render(<AppStudioSection initialAppId="app-1" onNavigate={onNavigate} />);
        await waitFor(() => expect(onNavigate).toHaveBeenCalledWith('apps/app-1'));
        expect(screen.queryByTestId('editor-shell')).not.toBeInTheDocument();
        expect(toastInfo.mock.calls[0][0]).toBe('You no longer build this app. It opens for you as an app to use.');
    });

    it('a builder taken off an app they cannot use lands on the Studio list with the sentence that says why', async () => {
        const toastInfo = vi.spyOn(toast, 'info');
        asMock(studioAppsApi.getApp).mockRejectedValue(Object.assign(new Error('You no longer build this app.'), { status: 403, code: 'no_longer_builder' }));
        const onNavigate = vi.fn();
        render(<AppStudioSection initialAppId="app-1" onNavigate={onNavigate} />);
        await waitFor(() => expect(onNavigate).toHaveBeenCalledWith('studio/apps'));
        expect(toastInfo.mock.calls[0][0]).toBe('You no longer build this app.');
        expect(await screen.findByText('My tracker')).toBeInTheDocument();
        expect(screen.queryByTestId('editor-shell')).not.toBeInTheDocument();
    });
});
