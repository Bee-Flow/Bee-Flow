import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useQueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { codeApp, DraftPin, inCodeEditor, overviewOf, serveCode, stopServing, TABLES } from './codeEditor.testkit';
import CodeRebuildCue from './CodeRebuildCue';
import { CODE_STATE_REFRESH_MS, codeStatePoll, retriesCodeState } from './useCodeBuildState';

/** What the tables panel does after a data model save: it reloads the app's table list. */
function ModelSaved() {
    const client = useQueryClient();
    return <button type="button" onClick={() => client.setQueryData(['studio-app-tables', 'app_code1'], [...TABLES])}>model saved</button>;
}

const PIN = { tree: `sha256:${'d'.repeat(64)}`, build: `sha256:${'e'.repeat(64)}`, schema: `sha256:${'f'.repeat(64)}`, bundle: `sha256:${'1'.repeat(64)}` };
const STALE = overviewOf({ status: 'ok' }, { stale: true, current: null });

afterEach(stopServing);

describe('CodeRebuildCue', () => {
    it('keeps the previous preview on a failed update and retries the same draft without exposing technical errors', async () => {
        const user = userEvent.setup();
        const askAi = vi.fn();
        const flush = vi.fn(async () => ({ ok: true }));
        const working = codeApp({ codeComponents: { Progress: { label: 'Progress', visual: true } } });
        const previous = { ...(working.code as Record<string, unknown>), bundle: 'old-preview' };
        let attempts = 0;
        const seen = serveCode(
            () => {
                attempts++;
                const failed = attempts === 1;
                const pin = failed ? { ...PIN, build: 'bad-preview', bundle: undefined } : PIN;
                return { body: { status: failed ? 'failed' : 'ok', buildId: pin.build, cached: false,
                    diagnostics: failed ? [{ message: 'Unexpected token in app.tsx' }] : [], pin } };
            },
            build => build === PIN.build ? overviewOf({ buildId: PIN.build, status: 'ok' }) : STALE,
        );
        const { container } = render(inCodeEditor(<><CodeRebuildCue appId="app_code1" /><DraftPin /></>,
            { ...working, code: previous }, { hasAssistant: true, askAi, flush }));
        const update = await screen.findByRole('button', { name: 'Update components' });
        expect(update).toHaveAccessibleDescription(/before publishing/);
        await user.click(update);
        await screen.findByRole('button', { name: 'Retry update' });
        expect(screen.getByRole('alert')).toHaveTextContent('Could not update the components.');
        expect(screen.getByTestId('draft-pin')).toHaveTextContent('old-preview');
        expect(container).not.toHaveTextContent(/Build code again|Open code|Unexpected token|\.tsx/);
        await user.click(screen.getByRole('button', { name: 'Fix with AI' }));
        expect(askAi).toHaveBeenCalledWith(expect.stringContaining('Preserve the layout'));
        expect(attempts).toBe(1);
        await user.click(screen.getByRole('button', { name: 'Retry update' }));
        await waitFor(() => expect(JSON.parse(screen.getByTestId('draft-pin').textContent!)).toEqual(PIN));
        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Retry update' })).toBeNull();
        expect(flush).toHaveBeenCalledTimes(2);
        expect(seen.filter(r => r.method === 'POST' && r.url.includes('/code/build'))).toHaveLength(2);
    });

    it('blocks an update if saving failed and keeps the repair controls after reopening a failed component', async () => {
        const seen = serveCode(() => ({ body: {} }));
        const user = userEvent.setup();
        render(inCodeEditor(<CodeRebuildCue variant="panel" appId="app_code1" />,
            codeApp({ codeComponents: { Progress: { visual: true } } }), { flush: async () => ({ ok: false }) }));
        await user.click(await screen.findByRole('button', { name: 'Retry update' }));
        expect(screen.getByRole('alert')).toHaveTextContent('Save the latest changes before updating.');
        expect(screen.queryByRole('button', { name: 'Fix with AI' })).toBeNull();
        expect(seen.some(r => r.method === 'POST')).toBe(false);
    });

    it('says nothing while the build the draft pins fits the data model', async () => {
        const seen = serveCode(() => ({ body: {} }));
        render(inCodeEditor(<CodeRebuildCue appId="app_code1" />));
        await waitFor(() => expect(seen.some((r) => r.url.split('?')[0].endsWith('/code'))).toBe(true));
        expect(screen.queryByRole('button', { name: 'Build code again' })).not.toBeInTheDocument();
    });

    it('an app without code components asks nothing', () => {
        const seen = serveCode(() => ({ body: {} }));
        render(inCodeEditor(<CodeRebuildCue appId="app_code1" />, codeApp({ codeComponents: {} })));
        expect(screen.queryByRole('button', { name: 'Build code again' })).not.toBeInTheDocument();
        expect(seen).toEqual([]);
    });

    it('a stale build without a current one: says the code must be built again, and the button builds and pins it', async () => {
        let built = false;
        const seen = serveCode(
            (req) => {
                if (!req.url.includes('/code/build')) return { body: {} };
                built = true;
                return { body: { status: 'ok', buildId: PIN.build, cached: false, diagnostics: [], pin: PIN } };
            },
            (build) => (built && build === PIN.build ? overviewOf({ buildId: PIN.build, status: 'ok' }) : STALE),
        );
        render(inCodeEditor(<><CodeRebuildCue appId="app_code1" /><DraftPin /></>));
        const button = await screen.findByRole('button', { name: 'Build code again' });
        expect(button).toHaveAccessibleDescription('The data model or the components changed since the code was built. Build the code again before you publish.');
        await userEvent.click(button);
        await waitFor(() => expect(JSON.parse(screen.getByTestId('draft-pin').textContent || 'null')).toEqual(PIN));
        expect(seen.some((r) => r.method === 'POST' && r.url.includes('/code/build'))).toBe(true);
        await waitFor(() => expect(screen.queryByRole('button', { name: 'Build code again' })).not.toBeInTheDocument());
    });

    it('a data model save in the editor asks for the build state at once, so a build for the old model is never left green', async () => {
        let saved = false;
        const seen = serveCode(() => ({ body: {} }), () => (saved ? STALE : overviewOf({ status: 'ok' })));
        render(inCodeEditor(<><CodeRebuildCue appId="app_code1" /><ModelSaved /></>));
        await waitFor(() => expect(seen.filter((r) => r.url.split('?')[0].endsWith('/code')).length).toBeGreaterThan(0));
        expect(screen.queryByRole('button', { name: 'Build code again' })).not.toBeInTheDocument();
        saved = true;
        await userEvent.click(screen.getByRole('button', { name: 'model saved' }));
        expect(await screen.findByRole('button', { name: 'Build code again' })).toBeInTheDocument();
    });

    it('a refusal (the 404 a builder who is not the owner gets) is not tried or asked again; anything else is', () => {
        expect(retriesCodeState(0, { status: 404 })).toBe(false);
        expect(retriesCodeState(0, { status: 503 })).toBe(true);
        expect(retriesCodeState(2, new Error('offline'))).toBe(false);
        expect(codeStatePoll(true, 'error')).toBe(false);
        expect(codeStatePoll(true, 'success')).toBe(CODE_STATE_REFRESH_MS);
        expect(codeStatePoll(false, 'success')).toBe(false);
    });

    it('a build that comes back red says so, so the cue does not just disappear', async () => {
        const red = { ...PIN, bundle: undefined };
        serveCode(
            (req) => ({ body: req.url.includes('/code/build') ? { status: 'failed', buildId: PIN.build, cached: false, diagnostics: [], pin: red } : {} }),
            (build) => (build === PIN.build ? overviewOf({ buildId: PIN.build, status: 'failed' }) : STALE),
        );
        render(inCodeEditor(<CodeRebuildCue appId="app_code1" />));
        await userEvent.click(await screen.findByRole('button', { name: 'Build code again' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('The code was built again but has problems. Open the code to see them.');
    });
});
