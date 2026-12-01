import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { deferred } from '@/test/mcpLibraryKit';
import { renderWithClient } from '@/test/render';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import { panelProps } from '../panels/panelProps.testkit';
import { createPendingBeeDraft, PendingBeeDraft } from '../usePendingBeeDraft';
import CoworkTaskShared from './CoworkTaskShared';
import { ITEM, RUN } from './taskWorld.testkit';

afterEach(() => vi.unstubAllGlobals());

const ADDRESS = window.location.href;
afterEach(() => window.history.replaceState(null, '', ADDRESS));

it('keeps the same box and draft through loading, the result and the earlier runs, and has each in the address', async () => {
    window.history.replaceState(null, '', '/app/cowork/shared-w1');
    const { promise, resolve } = deferred<Response>();
    vi.stubGlobal('fetch', (url: string) => String(url).endsWith('/shared/w1') ? promise : Promise.resolve(jsonResponse({items: []})));
    renderWithClient(<CoworkTaskShared {...panelProps({kind: 'shared', id: 'w1'})} />);
    const user = userEvent.setup();
    const input = screen.getByRole('textbox', {name: 'Ask Bee…'});
    // While it opens it has its header already.
    expect(screen.getByRole('heading', {level: 1, name: 'Shared assignment'})).toBeVisible();
    await user.type(input, 'hello');
    await act(async () => resolve(jsonResponse({role: 'viewer', item: ITEM, runs: [RUN]})));
    expect(await screen.findByTestId('cowork-task-result-text')).toHaveTextContent(RUN.result);
    expect(screen.getByRole('heading', {level: 1, name: ITEM.title})).toBeVisible();
    expect(screen.getByRole('textbox', {name: 'Ask Bee…'})).toBe(input);
    expect(input).toHaveValue('hello');
    await user.clear(input);
    await user.type(input, 'Open history{Enter}');
    expect(screen.getByRole('tab', {name: 'Earlier runs'})).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('cowork-task-runs')).toBeVisible();
    expect(window.location.search).toBe('?tab=runs');
    act(() => { window.history.back(); });
    expect(await screen.findByTestId('cowork-task-result-text')).toBeVisible();
    expect(screen.getByRole('textbox', {name: 'Ask Bee…'})).toBe(input);
});

it('says when a repeating one runs, with its time', async () => {
    const nextRunAt = new Date(2099, 10, 30, 16, 0).toISOString();
    stubRecordingFetch(({url}) => jsonResponse(url.endsWith('/shared/w1') ? {role: 'viewer', item: {...ITEM, repeatInterval: 'weekdays', nextRunAt}, runs: []} : {items: []}));
    renderWithClient(<CoworkTaskShared {...panelProps({kind: 'shared', id: 'w1'})} />);
    expect(await screen.findByTestId('cowork-task-when')).toHaveTextContent('Every weekday 16:00 · as a colleague set it up');
});

it.each([
    ['waiting', /^Waits · .*Waits for a decision\./],
    ['stopped', /^Stopped · .*Its owner stopped it\./],
])('a run that is %s is told as a reader sees it, and what the server says about it is no result', async (status, words) => {
    const run = {...RUN, status, producedOutput: undefined, result: 'This run is waiting for a decision. It continues when you have decided, under Approvals.'};
    stubRecordingFetch(({url}) => jsonResponse(url.endsWith('/shared/w1') ? {role: 'viewer', item: ITEM, runs: [run]} : {items: []}));
    renderWithClient(<CoworkTaskShared {...panelProps({kind: 'shared', id: 'w1'})} />);
    expect(await screen.findByTestId('cowork-task-result')).toHaveTextContent(words);
    expect(screen.queryByText(/under Approvals|You stopped/)).toBeNull();
});

it('recovers a failed shared read, and says that a revoked share is gone, with the way back', async () => {
    let status = 503;
    stubRecordingFetch(({url}) => url.endsWith('/shared/w1') ? jsonResponse({}, status) : jsonResponse({items: []}));
    const close = vi.fn();
    renderWithClient(<CoworkTaskShared {...panelProps({kind: 'shared', id: 'w1'}, {close})} />);
    const user = userEvent.setup();
    expect(await screen.findByRole('alert')).toHaveTextContent('I couldn’t open this assignment.');
    expect(screen.queryByTestId('cowork-task-gone')).toBeNull();
    status = 403;
    await user.click(screen.getByRole('button', {name: 'Try again'}));
    expect(await screen.findByTestId('cowork-task-gone')).toBeVisible();
    // The page's own header, and no box to ask about an assignment that is not there.
    expect(screen.getByRole('heading', {level: 1, name: 'Assignment'})).toBeVisible();
    expect(screen.queryByRole('textbox')).toBeNull();
    await user.click(within(screen.getByTestId('cowork-task-gone')).getByRole('button', {name: 'Back to Cowork'}));
    expect(close).toHaveBeenCalled();
});

it('submits the question from a pending route against the shared assignment, while preserving the next draft', async () => {
    const read = deferred<Response>();
    const ask = vi.fn();
    vi.stubGlobal('fetch', (url: string, options?: RequestInit) => {
        if (String(url).endsWith('/shared/w1')) return read.promise;
        if (String(url).endsWith('/w1/conversation')) {
            ask(JSON.parse(String(options?.body)));
            return Promise.resolve(jsonResponse({action: 'answer', answer: 'It is ready.'}));
        }
        return Promise.resolve(jsonResponse({items: []}));
    });
    const draft = createPendingBeeDraft();
    draft.update({question: 'What is ready?', text: 'Second question'});
    renderWithClient(<PendingBeeDraft.Provider value={draft}><CoworkTaskShared {...panelProps({kind: 'shared', id: 'w1'})} /></PendingBeeDraft.Provider>);
    const input = screen.getByRole('textbox', {name: 'Ask Bee…'});
    expect(input).toHaveValue('Second question');
    await act(async () => read.resolve(jsonResponse({role: 'viewer', item: ITEM, runs: [RUN]})));
    expect(await screen.findByText('It is ready.')).toBeVisible();
    expect(ask).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({view: 'shared', message: 'What is ready?'}));
    expect(input).toHaveValue('Second question');
});

it('opens the reader’s import form directly from a shared assignment and explains organisation access in place', async () => {
    let action = 'org';
    const open = vi.fn();
    stubRecordingFetch(({url}) => {
        if (url.endsWith('/shared/w1')) return jsonResponse({role: 'viewer', item: ITEM, runs: []});
        if (url.endsWith('/conversation')) return jsonResponse({action, section: 'import', answer: 'Opening.'});
        return jsonResponse({items: []});
    });
    renderWithClient(<CoworkTaskShared {...panelProps({kind: 'shared', id: 'w1'}, {open})} />);
    const user = userEvent.setup();
    const input = screen.getByRole('textbox', {name: 'Ask Bee…'});
    await user.type(input, 'Open my admin settings{Enter}');
    expect(await screen.findByText('Only administrators of your organisation can see and change these rules.')).toBeVisible();
    expect(open).not.toHaveBeenCalled();
    action = 'templates';
    await user.type(input, 'Import another assignment{Enter}');
    await waitFor(() => expect(open).toHaveBeenCalledWith({kind: 'templates', section: 'import'}));
});
