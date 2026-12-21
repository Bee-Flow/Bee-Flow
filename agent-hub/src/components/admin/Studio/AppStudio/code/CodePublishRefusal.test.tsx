import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RefusedError } from '@/api/mutate';
import { codeApp, DraftPin, inCodeEditor, serveCode, stopServing } from './codeEditor.testkit';
import { asBuilder } from '../collab/buildRights.testkit';
import CodePublishRefusal, { codeRefusalKey, codeRefusalKeyOfCheck } from './CodePublishRefusal';

const PIN = { tree: `sha256:${'d'.repeat(64)}`, build: `sha256:${'e'.repeat(64)}`, schema: `sha256:${'f'.repeat(64)}`, bundle: `sha256:${'1'.repeat(64)}` };
const refused = (status: number, body: unknown) => new RefusedError('refused', { status, body });

afterEach(stopServing);

describe('a publication refused for the app\'s code', () => {
    it('never publishes after a failed visual update and keeps the previous preview', async () => {
        const user = userEvent.setup();
        const previous = codeApp({ codeComponents: { PartA: { visual: true, label: 'Cards' } }, code: { build: 'current', bundle: 'working' } });
        const onPublishAgain = vi.fn();
        serveCode(() => ({ body: { status: 'failed', buildId: 'failed', pin: { ...PIN, bundle: undefined } } }));
        const { container } = render(inCodeEditor(
            <><CodePublishRefusal appId="app_code1" messageKey="studio_code.publish_build_failed" onPublishAgain={onPublishAgain} /><DraftPin /></>, previous,
        ));
        await user.click(screen.getByRole('button', { name: 'Update components and publish' }));
        expect(await screen.findByText('Could not update the components.')).toBeVisible();
        expect(screen.getByTestId('draft-pin')).toHaveTextContent('working');
        expect(container).not.toHaveTextContent(/build code|the code|open code/i);
        expect(onPublishAgain).not.toHaveBeenCalled();
    });

    it('is told apart from any other failure by its status and code, with the sentence as a key', () => {
        const stale = refused(409, { error: 'The code was built for an older version.', code: 'code.build_stale', msgs: [{ key: 'studio_code.publish_build_stale' }] });
        expect(codeRefusalKey(stale)).toBe('studio_code.publish_build_stale');
        expect(codeRefusalKey(refused(409, { code: 'code.not_built' }))).toBe('studio_code.publish_not_built');
        // A sentence key it does not know: the one its code stands for.
        expect(codeRefusalKey(refused(409, { code: 'code.build_failed', msgs: [{ key: 'studio_golive.build_red' }] }))).toBe('studio_code.publish_build_failed');
        expect(codeRefusalKey(refused(409, { code: 'go_live.waiting' }))).toBeNull();
        expect(codeRefusalKey(refused(409, { code: 'code.unknown' }))).toBeNull();
        expect(codeRefusalKey(refused(422, { code: 'code.not_built' }))).toBeNull();
        expect(codeRefusalKey(new Error('offline'))).toBeNull();
    });

    it('the check\'s line about the build stands for the same refusal; other lines do not', () => {
        expect(codeRefusalKeyOfCheck({ lines: [{ code: 'table_wider', need: 'ack' }, { code: 'build_stale', need: 'fix' }] })).toBe('studio_code.publish_build_stale');
        expect(codeRefusalKeyOfCheck({ lines: [{ code: 'build_missing', need: 'fix' }] })).toBe('studio_code.publish_not_built');
        expect(codeRefusalKeyOfCheck({ lines: [{ code: 'table_wider', need: 'fix' }] })).toBeNull();
        expect(codeRefusalKeyOfCheck(null)).toBeNull();
    });

    it('says the sentence in the person\'s words, and its button builds and publishes again with the new pin drawn in the draft', async () => {
        const seen = serveCode((req) => ({ body: req.url.includes('/code/build') ? { status: 'ok', buildId: PIN.build, cached: false, diagnostics: [], pin: PIN } : {} }));
        // The save that follows reads the draft as last drawn: by then the pin must be on screen.
        let drawnAtPublish: unknown = null;
        const onPublishAgain = vi.fn(async () => { drawnAtPublish = JSON.parse(screen.getByTestId('draft-pin').textContent || 'null'); });
        render(inCodeEditor(<><CodePublishRefusal appId="app_code1" messageKey="studio_code.publish_build_stale" onPublishAgain={onPublishAgain} /><DraftPin /></>));
        expect(screen.getByRole('alert')).toHaveTextContent('The code was built for an older version of its components or data model. Build it again, then publish.');
        await userEvent.click(screen.getByRole('button', { name: 'Build the code and publish again' }));
        await waitFor(() => expect(onPublishAgain).toHaveBeenCalledTimes(1));
        expect(seen.some((r) => r.method === 'POST' && r.url.includes('/code/build'))).toBe(true);
        expect(drawnAtPublish).toEqual(PIN);
    });

    it('no button where a build cannot help, nor for someone who may not build the code', () => {
        serveCode(() => ({ body: {} }));
        const { unmount } = render(inCodeEditor(<CodePublishRefusal appId="app_code1" messageKey="studio_code.publish_build_stale" canBuild={false} onPublishAgain={vi.fn()} />));
        expect(screen.getByRole('alert')).toBeInTheDocument();
        expect(screen.queryByRole('button')).not.toBeInTheDocument();
        unmount();
        render(inCodeEditor(asBuilder(<CodePublishRefusal appId="app_code1" messageKey="studio_code.publish_build_stale" onPublishAgain={vi.fn()} />)));
        expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });

    it('a build that comes back red publishes nothing and says so', async () => {
        serveCode((req) => ({ body: req.url.includes('/code/build') ? { status: 'failed', buildId: PIN.build, cached: false, diagnostics: [], pin: { ...PIN, bundle: undefined } } : {} }));
        const onPublishAgain = vi.fn();
        render(inCodeEditor(<CodePublishRefusal appId="app_code1" messageKey="studio_code.publish_not_built" onPublishAgain={onPublishAgain} />));
        await userEvent.click(screen.getByRole('button', { name: 'Build the code and publish again' }));
        expect(await screen.findByText('The code was built again but has problems. Open the code to see them.')).toBeInTheDocument();
        expect(onPublishAgain).not.toHaveBeenCalled();
    });
});
