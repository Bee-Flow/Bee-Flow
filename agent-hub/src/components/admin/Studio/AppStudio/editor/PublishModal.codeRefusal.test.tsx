import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { codeApp, inCodeEditor, serveCode, stopServing } from '../code/codeEditor.testkit';
import type { CodeRequest } from '../code/codeEditor.testkit';
import type { GoLiveLine, GoLiveView } from '../tests/goLiveApi';
import type { PendingPublication } from './header/usePendingPublication';
import PublishModal from './PublishModal';

/**
 * A publication the app's code stands in the way of (server: appStudio/code/publishGate.mts, and
 * the check's line about the build, appStudio/goLive/judge.mts) is said in the dialog with the
 * button that builds the code and publishes again: when the check names the build before anyone
 * presses Publish, when Publish is refused, and when a publication that waited for its check ends
 * refused for it. After a green build the draft is saved, the check read again, and Publish
 * follows only when that check asks nothing more. No button where a build cannot help.
 */

const PIN = { tree: `sha256:${'d'.repeat(64)}`, build: `sha256:${'e'.repeat(64)}`, schema: `sha256:${'f'.repeat(64)}`, bundle: `sha256:${'1'.repeat(64)}` };
const APP = { id: 'app_code1', name: 'Orders', isPublished: true, sharedGroups: [] };
const STALE = { status: 409, body: { error: 'The code was built for an older version.', code: 'code.build_stale', msgs: [{ key: 'studio_code.publish_build_stale' }] } };
const SENTENCE = 'The code was built for an older version of its components or data model. Build it again, then publish.';
const BUILD_STALE: GoLiveLine = { key: 'build_stale', code: 'build_stale', need: 'fix', text: 'The build of the app\'s code is older than its code.', msg: { key: 'studio_golive.build_stale' } };
const ASKS_ACK: GoLiveLine = { key: 'table_wider:sales:orders.read', code: 'table_wider', need: 'ack', text: 'Sales now reads every order.' };
const ENDED: PendingPublication = {
    following: false, round: null,
    status: { state: 'refused', since: '2026-12-11T10:00:00Z', endedAt: '2026-12-11T10:01:00Z', text: 'Not published.', msg: { key: 'studio_golive.waiting_refused', values: { reason: { key: 'studio_golive.build_stale' } } } },
};

function checkView(lines: GoLiveLine[]): GoLiveView {
    const fix = lines.find(line => line.need === 'fix');
    return {
        outcome: lines.length ? 'blocked' : 'pass', sentence: lines.length ? 'Not yet.' : 'Ready.',
        ...(fix && { sentenceMsg: { key: 'studio_golive.sentence_blocked_publish', values: { line: fix.msg ?? fix.text } } }),
        policy: { policy: 'warn', source: 'default', defaultPolicy: 'warn', orgMinimum: null, appPolicy: null },
        exempt: false, lines, missingAcks: [], missingReasons: [], fingerprint: 'fp', impact: { changes: [], typeChanges: [] }, round: null, tests: [],
    };
}

interface Stage { built: boolean; saved: boolean }

/**
 * The server of these tests: the build answers green; the check names the stale build until the
 * draft was saved after a build (`after` is what it names then); Publish is refused for the stale
 * build until then. `log` holds every request and every save, in order.
 */
function server({ check = [BUILD_STALE], after = [] }: { check?: GoLiveLine[]; after?: GoLiveLine[] } = {}) {
    const stage: Stage = { built: false, saved: false };
    const log: string[] = [];
    const seen = serveCode((req: CodeRequest) => {
        log.push(`${req.method} ${req.url.split('?')[0].split('/').pop()}`);
        if (req.url.includes('/code/build')) { stage.built = true; return { body: { status: 'ok', buildId: PIN.build, cached: false, diagnostics: [], pin: PIN } }; }
        if (req.url.includes('/publish')) return stage.saved ? { body: { isPublished: true, sharedGroups: [], publishedVersion: 4 } } : STALE;
        return { body: {} };
    }, undefined, (req) => {
        if (!req.url.split('?')[0].endsWith('/golive')) return null;
        log.push('GET golive');
        return { body: checkView(stage.saved ? after : check) };
    });
    const onFlush = vi.fn(async () => { log.push('save'); if (stage.built) stage.saved = true; return { ok: true }; });
    return { seen, log, onFlush };
}

/**
 * What happened from the build on: the build, then from the first save on (a read of the check
 * the build's own refresh starts may come before it), repeated reads counted once.
 */
function afterBuild(log: string[]): string[] {
    const build = log.indexOf('POST build');
    if (build < 0) return [];
    const rest = log.slice(log.indexOf('save', build));
    return ['POST build', ...rest.filter((step, i) => step !== rest[i - 1])];
}

/**
 * The dialog's check section is loaded on demand, and the lines it holds read the check when they
 * mount: wait for it before pressing anything, so its first read is part of the dialog opening and
 * not of the steps after the build.
 */
async function checkSectionShown(): Promise<void> {
    await screen.findByTestId('publish-check');
}

afterEach(stopServing);

describe('PublishModal: a refusal for the app\'s code', () => {
    it('shows a component update once with its action, keeps the other checks and still requires their acknowledgement', async () => {
        const definition = codeApp({ codeComponents: { PartA: { visual: true, label: 'Activity overview' } } });
        const { onFlush } = server({ check: [BUILD_STALE, ASKS_ACK], after: [ASKS_ACK] });
        const onPublished = vi.fn();
        render(inCodeEditor(<PublishModal open app={APP} onFlush={onFlush} onPublished={onPublished} />, definition));
        expect(await screen.findByText(ASKS_ACK.text)).toBeVisible();
        expect(screen.getAllByText(/Update the components to use the latest changes/)).toHaveLength(1);
        expect(screen.getByRole('button', { name: 'Publish' })).toHaveAccessibleDescription(/Review the component update/);
        expect(screen.queryByText(/build|code|Publishing is blocked/i)).toBeNull();
        expect(screen.getByRole('button', { name: 'Publish' })).toBeDisabled();
        await userEvent.click(screen.getByRole('button', { name: 'Update components and publish' }));
        await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
        expect(screen.getByRole('button', { name: 'Publish' })).toHaveAccessibleDescription(/Acknowledge the lines/);
        expect(onPublished).not.toHaveBeenCalled();
    });

    it('the check names the stale build: Publish is off, the sentence has its button, which builds, saves, reads the check again and publishes', async () => {
        const { log, onFlush } = server();
        const onPublished = vi.fn();
        render(inCodeEditor(<PublishModal open app={APP} onFlush={onFlush} onClose={() => {}} onPublished={onPublished} />));
        expect(await screen.findByRole('alert')).toHaveTextContent(SENTENCE);
        expect(screen.getByRole('button', { name: 'Publish' })).toBeDisabled();
        await checkSectionShown();
        await userEvent.click(screen.getByRole('button', { name: 'Build the code and publish again' }));
        await waitFor(() => expect(onPublished).toHaveBeenCalledTimes(1));
        expect(afterBuild(log)).toEqual(['POST build', 'save', 'GET golive', 'save', 'PATCH publish']);
    });

    it('a fresh check that still asks something keeps the dialog on it, without publishing', async () => {
        const { log, onFlush } = server({ after: [ASKS_ACK] });
        const onPublished = vi.fn();
        render(inCodeEditor(<PublishModal open app={APP} onFlush={onFlush} onClose={() => {}} onPublished={onPublished} />));
        await checkSectionShown();
        await userEvent.click(await screen.findByRole('button', { name: 'Build the code and publish again' }));
        await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
        expect(afterBuild(log)).toEqual(['POST build', 'save', 'GET golive']);
        expect(screen.getByRole('button', { name: 'Publish' })).toHaveAccessibleDescription('Acknowledge the lines of the check first. Still open: 1.');
        expect(onPublished).not.toHaveBeenCalled();
    });

    it('Publish refused for a stale build the check had not named yet: the sentence with its button, which publishes after the build', async () => {
        const { log, onFlush } = server({ check: [] });
        const onPublished = vi.fn();
        render(inCodeEditor(<PublishModal open app={APP} onFlush={onFlush} onClose={() => {}} onPublished={onPublished} />));
        await waitFor(() => expect(screen.getByRole('button', { name: 'Publish' })).toBeEnabled());
        await checkSectionShown();
        await userEvent.click(screen.getByRole('button', { name: 'Publish' }));
        expect(await screen.findByRole('alert')).toHaveTextContent(SENTENCE);
        expect(onPublished).not.toHaveBeenCalled();
        await userEvent.click(screen.getByRole('button', { name: 'Build the code and publish again' }));
        await waitFor(() => expect(onPublished).toHaveBeenCalledTimes(1));
        expect(afterBuild(log)).toEqual(['POST build', 'save', 'GET golive', 'save', 'PATCH publish']);
    });

    it('a publication that waited for its check and ended refused for the code: the same sentence and button, and the button publishes', async () => {
        const { log, onFlush } = server();
        const onPublished = vi.fn();
        const onPendingSeen = vi.fn();
        render(inCodeEditor(<PublishModal open app={APP} pending={ENDED} onFlush={onFlush} onPendingSeen={onPendingSeen} onClose={() => {}} onPublished={onPublished} />));
        expect(screen.getAllByRole('alert')[0]).toHaveTextContent(SENTENCE);
        expect(screen.queryByTestId('publish-pending-end')).not.toBeInTheDocument();
        await checkSectionShown();
        await userEvent.click(screen.getByRole('button', { name: 'Build the code and publish again' }));
        await waitFor(() => expect(onPublished).toHaveBeenCalledTimes(1));
        expect(afterBuild(log)).toEqual(['POST build', 'save', 'GET golive', 'save', 'PATCH publish']);
        expect(onPendingSeen).toHaveBeenCalled();
    });

    it('a managed app: the sentence without the button, as a build of the draft cannot change its stage\'s release', () => {
        server();
        render(inCodeEditor(<PublishModal open app={APP} managed pending={ENDED} onClose={() => {}} />));
        expect(screen.getByRole('alert')).toHaveTextContent(SENTENCE);
        expect(screen.queryByRole('button', { name: 'Build the code and publish again' })).not.toBeInTheDocument();
    });

    it('choosing Private drops a refusal of Publish, and offers no build for a waiting publication\'s end', async () => {
        const { onFlush } = server({ check: [] });
        const { unmount } = render(inCodeEditor(<PublishModal open app={APP} onFlush={onFlush} onClose={() => {}} />));
        await waitFor(() => expect(screen.getByRole('button', { name: 'Publish' })).toBeEnabled());
        await userEvent.click(screen.getByRole('button', { name: 'Publish' }));
        expect(await screen.findByRole('alert')).toHaveTextContent(SENTENCE);
        await userEvent.click(screen.getByRole('radio', { name: /Private/i }));
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        unmount();
        render(inCodeEditor(<PublishModal open app={APP} pending={ENDED} onClose={() => {}} />));
        await userEvent.click(screen.getByRole('radio', { name: /Private/i }));
        expect(screen.getByRole('alert')).toHaveTextContent(SENTENCE);
        expect(screen.queryByRole('button', { name: 'Build the code and publish again' })).not.toBeInTheDocument();
    });
});
