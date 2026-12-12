import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useQueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, it } from 'vitest';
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
