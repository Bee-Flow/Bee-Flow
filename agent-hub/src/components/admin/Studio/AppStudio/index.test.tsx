import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The editor shell is built by a separate module (heavy, own chunk); the
// section only relies on its { app, onClose, onAppUpdated } contract.
vi.mock('./editor/AppEditorShell', () => ({
    default: ({ app, initialView, onClose, onAppUpdated }: { app?: { name?: string }; initialView?: string | null; onClose?: () => void; onAppUpdated: (app: unknown) => void }) => (
        <div data-testid="editor-shell">
            <span>editing:{app?.name}</span>
            <span>view:{initialView || 'canvas'}</span>
            <button type="button" onClick={onClose}>close-editor</button>
            <button type="button" onClick={() => onAppUpdated({ ...app, name: 'Updated name' })}>
                rename-from-editor
            </button>
        </div>
    ),
}));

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
import { asMock } from '@/test/mocks';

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

    it('opens a deep-linked app on the canvas otherwise', async () => {
        render(<AppStudioSection initialAppId="app-1" initialAppView="nonsense" />);
        expect(await screen.findByText('view:canvas')).toBeInTheDocument();
    });

    it('shows the list, then opens the editor on card click and reports editing', async () => {
        const user = userEvent.setup();
        const onNavigate = vi.fn();
        const onEditingChange = vi.fn();
        render(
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

    it('surfaces a friendly error and stays on the list when the app cannot be opened', async () => {
        const err: Error & { status?: number } = new Error('App not found');
        err.status = 404;
        asMock(studioAppsApi.getApp).mockRejectedValue(err);
        const onEditingChange = vi.fn();
        render(<AppStudioSection initialAppId="nope" onEditingChange={onEditingChange} />);

        expect(await screen.findByText('My tracker')).toBeInTheDocument();
        expect(screen.queryByTestId('editor-shell')).not.toBeInTheDocument();
        expect(onEditingChange).not.toHaveBeenCalledWith(true);
    });
});
