import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { expect, vi } from 'vitest';
import type { Mock } from 'vitest';
import scopedStorage, { setCurrentUser } from '@/utils/scopedStorage';
import { BuildRightsContext } from '../collab/buildRights';
import type { WithRights } from '../collab/buildRights';
import { EditorChromeContext } from '../editor/EditorChromeContext';
import type { EditorChromeValue } from '../editor/EditorChromeContext';
import type { AppDefinition } from '../inspector/appDefinition';
import { AppEditorProvider, useAppEditor } from '../state/AppEditorContext';
import { KITCHEN_SINK } from '../state/sampleDefinitions';
import { studioAppsApi } from '../studioAppsApi';
import BuilderChatPane from './BuilderChatPane';
import type { BuilderChatPaneProps } from './BuilderChatPane';

export const ctxRef: { current: ReturnType<typeof useAppEditor> | null } = { current: null };

function Probe() {
    const ctx = useAppEditor();
    useEffect(() => { ctxRef.current = ctx; });
    return null;
}

export function resetPane() {
    vi.clearAllMocks();
    ctxRef.current = null;
    setCurrentUser('u1');
    for (const key of ['appBuilderTier', 'appBuilderWorkMode', 'appBuilderPlanLarge']) scopedStorage.removeItem(key);
    vi.mocked(studioAppsApi.getBuilderSession).mockRejectedValue(Object.assign(new Error('no session'), { status: 404 }));
}

type PaneProps = Omit<BuilderChatPaneProps, 'appId'>;
interface Options extends PaneProps {
    chrome?: EditorChromeValue;
    queryClient?: QueryClient;
    definition?: AppDefinition;
    rights?: WithRights['rights'];
}

/** Each test suite supplies its own mock transport. */
export function createPaneDriver(transport: Mock<(url: string, options?: RequestInit) => Promise<Response>>) {
    /** Tier and table queries also run at mount. Only the builder consumes a stream. */
    function mockAuthFetchStreams(...streams: Response[]) {
        let i = 0;
        transport.mockImplementation(async url => {
            if (String(url).includes('/data/tables')) return Response.json({ tables: [] });
            if (String(url).includes('/ai/config/tiers-for-user')) return Response.json({});
            return streams[Math.min(i++, streams.length - 1)];
        });
    }

    const streamCalls = () => transport.mock.calls.filter(([url]) => String(url).includes('/builder/stream'));

    function mountPane({ chrome, queryClient, definition, rights, ...props }: Options, streams?: Response[]) {
        if (streams) mockAuthFetchStreams(...streams);
        const handles = chrome ?? { commitTurn: vi.fn(), markSaved: vi.fn(), publishBuildCue: vi.fn() };
        const qc = queryClient ?? new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const ui = (p: PaneProps) => (
            <QueryClientProvider client={qc}>
                <AppEditorProvider app={{ id: 'app-1', definition: definition ?? KITCHEN_SINK, version: 3 }}>
                    <EditorChromeContext.Provider value={handles}>
                        <BuildRightsContext.Provider value={{ rights }}>
                            <BuilderChatPane appId="app-1" {...p} />
                        </BuildRightsContext.Provider>
                        <Probe />
                    </EditorChromeContext.Provider>
                </AppEditorProvider>
            </QueryClientProvider>
        );
        const view = render(ui(props));
        return { chrome: handles, rerenderWith: (p: PaneProps) => view.rerender(ui(p)) };
    }

    const renderPane = (options: Options = {}) => mountPane(options).chrome;

    async function sendMessage(text: string) {
        const user = userEvent.setup();
        const textarea = screen.getByLabelText('Message the AI builder');
        await user.clear(textarea);
        await user.type(textarea, text + '{Enter}');
        await waitFor(() => expect(streamCalls().length).toBeGreaterThan(0));
        return textarea;
    }

    return { streamCalls, mockAuthFetchStreams, mountPane, renderPane, sendMessage };
}
