import { act, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/utils/helpers', () => ({
    API_BASE: '',
    authFetch: (...args) => globalThis.__authFetch(...args),
}));
// The live feed is not switched off here but intercepted: the behaviour these
// tests guard is precisely what happens when an event comes in.
vi.mock('@/hooks/useProjectStream', () => ({
    default: (opts) => { globalThis.__stream = opts; },
}));

// The members panel belongs to the project workspace and has its own tests;
// here it only has to receive the right Solution, role and person.
vi.mock('@/components/projects/workspace/ProjectMembersPanel', () => ({
    default: ({ projectId, role, currentUserId, onLeft }) => (
        <div>
            <div data-testid="members-panel">{`${projectId}:${role}:${currentUserId}`}</div>
            <button type="button" data-testid="members-panel-left" onClick={() => onLeft?.()}>left</button>
        </div>
    ),
}));

const licence = vi.hoisted(() => ({ packaging: true }));
vi.mock('@/components/licensing/LicenseContext', () => ({
    useLicenseContext: () => ({ hasFeature: feature => feature !== 'blueprint_packaging' || licence.packaging, entDegraded: false, entError: null }),
}));

import { renderWithClient } from '@/test/render';
import SolutionDetail from './SolutionDetail';

/**
 * The seam between the Solution and the release track: the two new tabs and the
 * “update available” banner.
 *
 * THE BANNER IS THE REASON THIS FILE EXISTS. It promises something about someone
 * else's Blueprint, so it may only speak if that Blueprint is in the ORG-SCOPED
 * gallery list — that is `listBlueprintsFor` on the server side, and the only list
 * this screen may believe about it. An event from the feed is a SIGNAL, not an
 * answer: the version number in the payload never reaches the screen, because an
 * event can concern a Blueprint this reader may not see.
 */

const CLEAN = { findings: [], blocked: false, complete: true, unavailable: [], requires: { items: [], counts: {} } };

const RELEASES = [{
    id: 'rel_3', version: 3, publishedAt: '2026-09-05T09:00:00Z',
    notes: {
        entities: [{ kind: 'app', entityId: 'app_1', name: 'Desk', change: 'changed', text: null }],
        omitted: 0, textsDropped: false,
    },
}];

/** Een Oplossing die uit bp1 is geïnstalleerd en op v2 staat. */
function installedProject(over = {}) {
    return {
        id: 'p1', name: 'Quotes', permission: 'owner',
        installedFromBlueprintId: 'bp1',
        update: { blueprintId: 'bp1', installedVersion: 2, latestVersion: 3, available: true },
        ...over,
    };
}

function mockFetch({ blueprints = [{ id: 'bp1', version: 3, solutionKey: 'sol_other', createdBy: 'u2' }],
    releases = RELEASES, installs = { installsHere: 2, installsElsewhere: 1 } } = {}) {
    globalThis.__authFetch = vi.fn(async (url) => {
        const ok = (body) => ({ ok: true, status: 200, json: async () => body });
        if (url.includes('/package/blueprints')) return ok({ blueprints });
        if (url.includes('/package/releases')) {
            return releases === null
                ? { ok: false, status: 500, json: async () => ({ error: 'Request failed' }) }
                : ok({ releases });
        }
        if (url.includes('/package/installs')) return ok(installs);
        if (url.includes('/completeness')) return ok(CLEAN);
        if (url.includes('/members')) return ok({ ownerId: 'u1', members: [] });
        if (url.includes('/resources')) return ok({ role: 'owner', notebooks: [], apps: [], automations: [], webpages: [], approvals: [] });
        if (url.includes('/graph')) return ok({ nodes: [], edges: [], externals: [], problems: [], unavailable: [], complete: true });
        if (url.includes('/activity')) return ok([]);
        return ok({});
    });
}

beforeEach(() => { globalThis.__stream = null; mockFetch(); });

describe('the update banner', () => {
    it('says a newer version is available when the scoped listing has the Blueprint', async () => {
        const { findByTestId } = renderWithClient(<SolutionDetail project={installedProject()} onBack={() => {}} />);
        expect((await findByTestId('solution-update-available')).textContent).toMatch(/Version 3/);
    });

    it('A BLUEPRINT OUTSIDE THIS READER\'S SCOPE PROMISES NOTHING', async () => {
        // The gallery list is org-scoped and does not know bp1: deleted, or from another
        // organisation. The screen may then name no version — and also not say that
        // everything is up to date.
        mockFetch({ blueprints: [{ id: 'bp_someone_else', version: 9 }] });
        const { findByTestId, queryByTestId } = renderWithClient(<SolutionDetail project={installedProject()} onBack={() => {}} />);
        await findByTestId('solution-update-unknown');
        expect(queryByTestId('solution-update-available')).toBeNull();
    });

    it('a Solution that came from no Blueprint gets no banner at all', async () => {
        const { queryByTestId } = renderWithClient(
            <SolutionDetail project={{ id: 'p1', name: 'Quotes', permission: 'owner', installedFromBlueprintId: null, update: null }} onBack={() => {}} />,
        );
        await waitFor(() => expect(globalThis.__authFetch).toHaveBeenCalled());
        expect(queryByTestId('solution-update-available')).toBeNull();
        expect(queryByTestId('solution-update-unknown')).toBeNull();
    });

    it('an unknown installed version is unknown, not "there is an update"', async () => {
        const { findByTestId, queryByTestId } = renderWithClient(
            <SolutionDetail project={installedProject({ update: { blueprintId: 'bp1', installedVersion: null } })} onBack={() => {}} />,
        );
        await findByTestId('solution-update-unknown');
        expect(queryByTestId('solution-update-available')).toBeNull();
    });

    it('only an owner is offered the button; everyone else still gets the sentence', async () => {
        mockFetch();
        globalThis.__authFetch = vi.fn(async (url) => {
            const ok = (body) => ({ ok: true, status: 200, json: async () => body });
            if (url.includes('/package/blueprints')) return ok({ blueprints: [{ id: 'bp1', version: 3 }] });
            if (url.includes('/resources')) return ok({ role: 'viewer' });
            if (url.includes('/completeness')) return ok(CLEAN);
            return ok({});
        });
        const { findByTestId, queryByTestId } = renderWithClient(
            <SolutionDetail project={installedProject({ permission: 'viewer' })} onBack={() => {}} />,
        );
        await findByTestId('solution-update-available');
        expect(queryByTestId('solution-update-open')).toBeNull();
    });
});

describe('blueprint.published on the live feed', () => {
    it('re-asks the SCOPED listing rather than believing the event', async () => {
        // Eerst niets in de galerij: geen belofte.
        mockFetch({ blueprints: [] });
        const { findByTestId, queryByTestId } = renderWithClient(<SolutionDetail project={installedProject()} onBack={() => {}} />);
        await findByTestId('solution-update-unknown');

        // The event mentions version 9. That number must NOT reach the screen —
        // the answer comes from the re-read, org-scoped list.
        mockFetch({ blueprints: [{ id: 'bp1', version: 4 }] });
        await act(async () => {
            globalThis.__stream.onEvent('blueprint.published', { payload: { version: 9 }, targetId: 'bp1' });
        });
        const banner = await findByTestId('solution-update-available');
        expect(banner.textContent).toMatch(/Version 4/);
        expect(banner.textContent).not.toMatch(/Version 9/);
        expect(queryByTestId('solution-update-unknown')).toBeNull();
    });

    it('an event about a Blueprint the reader still may not see changes nothing', async () => {
        mockFetch({ blueprints: [] });
        const { findByTestId, queryByTestId } = renderWithClient(<SolutionDetail project={installedProject()} onBack={() => {}} />);
        await findByTestId('solution-update-unknown');

        await act(async () => {
            globalThis.__stream.onEvent('blueprint.published', { payload: { version: 12 }, targetId: 'bp1' });
        });
        await waitFor(() => expect(globalThis.__authFetch.mock.calls.filter(([u]) => String(u).includes('/package/blueprints')).length)
            .toBeGreaterThan(1));
        expect(queryByTestId('solution-update-available')).toBeNull();
    });

    it('refreshes the release history too', async () => {
        const user = userEvent.setup();
        const { findByText } = renderWithClient(<SolutionDetail project={installedProject()} onBack={() => {}} />);
        await user.click(await findByText('Versions'));
        await findByText('Desk');
        const before = globalThis.__authFetch.mock.calls.filter(([u]) => String(u).includes('/package/releases')).length;
        await act(async () => {
            globalThis.__stream.onEvent('blueprint.published', { payload: {} });
        });
        await waitFor(() => expect(globalThis.__authFetch.mock.calls.filter(([u]) => String(u).includes('/package/releases')).length)
            .toBeGreaterThan(before));
    });
});

describe('filing on the live feed', () => {
    const reads = (part) => globalThis.__authFetch.mock.calls.filter(([u]) => String(u).includes(part)).length;

    // A notebook, document or meeting filed in or out is announced as
    // content.moved_in / content.moved_out, not as resource_added / _removed;
    // the Solution's contents, graph and publish check must follow either way.
    it.each(['content.moved_in', 'content.moved_out'])('%s refetches the contents, the graph and the check', async (kind) => {
        renderWithClient(<SolutionDetail project={installedProject()} onBack={() => {}} />);
        await waitFor(() => expect(reads('/graph')).toBeGreaterThan(0));
        await waitFor(() => expect(reads('/completeness')).toBeGreaterThan(0));
        const before = { resources: reads('/resources'), graph: reads('/graph'), completeness: reads('/completeness') };
        await act(async () => { globalThis.__stream.onEvent(kind, { targetId: 'nb1' }); });
        await waitFor(() => {
            expect(reads('/resources')).toBeGreaterThan(before.resources);
            expect(reads('/graph')).toBeGreaterThan(before.graph);
            expect(reads('/completeness')).toBeGreaterThan(before.completeness);
        });
    });
});

describe('the two new tabs', () => {
    it('Versions shows the boolean diff even when no summary line was written', async () => {
        const user = userEvent.setup();
        const { findByText, findByTestId } = renderWithClient(<SolutionDetail project={installedProject()} onBack={() => {}} />);
        await user.click(await findByText('Versions'));
        expect(await findByTestId('version-group-changed')).toBeTruthy();
        expect(await findByTestId('version-note-nosummary')).toBeTruthy();
    });

    it('a release history that could not be read does not read as "never published"', async () => {
        const user = userEvent.setup();
        mockFetch({ releases: null });
        const { findByText, findByTestId, queryByTestId } = renderWithClient(<SolutionDetail project={installedProject()} onBack={() => {}} />);
        await user.click(await findByText('Versions'));
        expect(await findByTestId('versions-unreadable')).toBeTruthy();
        expect(queryByTestId('versions-none')).toBeNull();
    });

    it('Installs shows the two counts and says the number is a lower bound', async () => {
        const user = userEvent.setup();
        const { findByText, findByTestId } = renderWithClient(<SolutionDetail project={installedProject()} onBack={() => {}} />);
        await user.click(await findByText('Installs'));
        expect((await findByTestId('installs-here')).textContent).toMatch(/2 Solutions/);
        expect((await findByTestId('installs-incomplete')).textContent).toMatch(/at least this many/);
    });

    it('the install count is asked for as the header paints, not only when the tab opens', async () => {
        renderWithClient(<SolutionDetail project={installedProject()} onBack={() => {}} />);
        await waitFor(() => expect(globalThis.__authFetch.mock.calls.some(([u]) => String(u).includes('/package/installs'))).toBe(true));
    });
});

describe('the upgrade dialog', () => {
    it('opens from the banner and asks the plan route for the Blueprint by id', async () => {
        const user = userEvent.setup();
        const { findByTestId } = renderWithClient(<SolutionDetail project={installedProject()} onBack={() => {}} />);
        await user.click(await findByTestId('solution-update-open'));
        await waitFor(() => {
            const call = globalThis.__authFetch.mock.calls.find(([u]) => String(u).includes('/package/upgrade/plan'));
            expect(call).toBeTruthy();
            expect(JSON.parse(call[1].body)).toEqual({ blueprintId: 'bp1' });
        });
    });
});

describe('who can open the Solution', () => {
    const membersReads = () => globalThis.__authFetch.mock.calls.filter(([u]) => String(u).includes('/members')).length;

    it('manages access in place instead of sending the builder to the projects pages', async () => {
        const { findByTestId, queryByText } = renderWithClient(
            <SolutionDetail project={installedProject()} onBack={() => {}} currentUserId="u1" />,
        );
        expect(await findByTestId('solution-manage-access')).toBeTruthy();
        expect(queryByText('Open in Projects')).toBeNull();
    });

    it('opens the members panel for this Solution, with the caller\'s role', async () => {
        const { findByTestId } = renderWithClient(
            <SolutionDetail project={installedProject()} onBack={() => {}} currentUserId="u1" />,
        );
        // The role comes from the resources read; wait for it before opening.
        await waitFor(() => expect(globalThis.__authFetch.mock.calls.some(([u]) => String(u).includes('/resources'))).toBe(true));
        await userEvent.click(await findByTestId('solution-manage-access'));
        expect((await findByTestId('members-panel')).textContent).toBe('p1:owner:u1');
    });

    it('re-reads the members for the header capsule when the dialog closes', async () => {
        const { findByTestId, queryByTestId } = renderWithClient(
            <SolutionDetail project={installedProject()} onBack={() => {}} currentUserId="u1" />,
        );
        await userEvent.click(await findByTestId('solution-manage-access'));
        await findByTestId('members-panel');
        const before = membersReads();
        await userEvent.keyboard('{Escape}');
        await waitFor(() => expect(queryByTestId('members-panel')).toBeNull());
        await waitFor(() => expect(membersReads()).toBeGreaterThan(before));
    });

    it('leaves the Solution page, and does not re-read its members, once the caller left it', async () => {
        const onBack = vi.fn();
        const { findByTestId, queryByTestId } = renderWithClient(
            <SolutionDetail project={installedProject({ permission: 'viewer' })} onBack={onBack} currentUserId="u2" />,
        );
        await userEvent.click(await findByTestId('solution-manage-access'));
        await findByTestId('members-panel');
        const before = membersReads();
        await userEvent.click(await findByTestId('members-panel-left'));
        await waitFor(() => expect(onBack).toHaveBeenCalledTimes(1));
        await waitFor(() => expect(queryByTestId('members-panel')).toBeNull());
        expect(membersReads()).toBe(before);
    });

    it('gives a viewer the panel too, as a viewer', async () => {
        mockFetch();
        const base = globalThis.__authFetch;
        globalThis.__authFetch = vi.fn(async (url, init) => (String(url).includes('/resources')
            ? { ok: true, status: 200, json: async () => ({ role: 'viewer', notebooks: [], apps: [], automations: [], webpages: [], approvals: [] }) }
            : base(url, init)));
        const { findByTestId } = renderWithClient(
            <SolutionDetail project={installedProject({ permission: 'viewer' })} onBack={() => {}} currentUserId="u2" />,
        );
        await waitFor(() => expect(globalThis.__authFetch.mock.calls.some(([u]) => String(u).includes('/resources'))).toBe(true));
        await userEvent.click(await findByTestId('solution-manage-access'));
        expect((await findByTestId('members-panel')).textContent).toBe('p1:viewer:u2');
    });
});

describe('a Solution with stages', () => {
    const DEV = { aheadOf: null, checks: { blocked: false, count: 0 } };
    const UAT = {
        stage: 'uat', projectId: 'p_uat', currentRelease: { id: 'rel_7', seq: 7 }, previousRelease: null,
        lastDeployment: { id: 'd7', status: 'succeeded', kind: 'deploy', releaseSeq: 7, finishedAt: '2026-10-01T10:00:00Z' },
        pending: null, bindingsPending: false, enabled: true, role: 'owner',
    };
    const PRD = { ...UAT, stage: 'prd', projectId: 'p_prd', currentRelease: { id: 'rel_5', seq: 5 }, lastDeployment: null };
    const STAGE_RESOURCES = {
        role: 'owner', notebooks: [],
        apps: [{ id: 'a1', name: 'Desk', userId: 'u1' }],
        automations: [{ id: 'r1', name: 'Check VAT', userId: 'u1', isActive: true }],
        webpages: [], approvals: [],
    };

    function mockStages({ pipeline = { dev: DEV, stages: [UAT, PRD], releases: [] }, pipelineOk = true, pipelineStatus = 500 } = {}) {
        globalThis.__authFetch = vi.fn(async (url) => {
            const ok = (body) => ({ ok: true, status: 200, json: async () => body });
            if (url.endsWith('/pipeline')) return pipelineOk ? ok(pipeline) : { ok: false, status: pipelineStatus, json: async () => ({}) };
            if (url.includes('/p_uat/resources')) return ok(STAGE_RESOURCES);
            if (url.includes('/p_uat/graph')) return ok({ nodes: [], edges: [], externals: [], problems: [], unavailable: [], complete: true });
            if (url.includes('/p_uat/stages') || url.includes('/stages/uat')) return ok({ enabled: true, bindingsPending: false, inbound: [{ kind: 'webhook', label: 'Webhook', url: 'https://x.example/webhook/abc' }] });
            if (url.includes('/deployments')) return ok({ deployments: [{ id: 'd7', status: 'succeeded', kind: 'deploy', releaseSeq: 7 }] });
            if (url.includes('/resources')) return ok({ role: 'owner', notebooks: [], apps: [], automations: [], webpages: [], approvals: [] });
            if (url.includes('/completeness')) return ok(CLEAN);
            if (url.includes('/package/blueprints')) return ok({ blueprints: [] });
            if (url.includes('/members')) return ok({ ownerId: 'u1', members: [] });
            return ok({});
        });
    }
    const project = { id: 'p1', name: 'Quotes', permission: 'owner', installedFromBlueprintId: null, update: null };
    const urlStage = () => new URLSearchParams(window.location.search).get('stage');
    afterEach(() => window.history.replaceState(null, '', '/'));

    it('shows the stage rail and a Pipeline tab for Dev', async () => {
        mockStages();
        const { findByTestId, findByText } = renderWithClient(<SolutionDetail project={project} onBack={() => {}} />);
        expect(await findByTestId('stage-rail')).toBeTruthy();
        expect(await findByText('Pipeline')).toBeTruthy();
    });

    it('a Solution without stages shows the rail with Set up stages, and the stages open nothing', async () => {
        mockStages({ pipeline: { dev: DEV, stages: [], releases: [] } });
        const { findByTestId } = renderWithClient(<SolutionDetail project={project} onBack={() => {}} />);
        expect((await findByTestId('stage-rail-action')).textContent).toBe('Set up stages');
        expect((await findByTestId('stage-rail-uat')).tagName).toBe('DIV');
    });

    it('a pipeline that could not be read keeps Dev and the Pipeline tab, and says so there', async () => {
        mockStages({ pipelineOk: false });
        const user = userEvent.setup();
        const { findByTestId, findByText, queryByTestId } = renderWithClient(<SolutionDetail project={project} onBack={() => {}} />);
        await findByTestId('solution-publish');
        expect(queryByTestId('stage-rail')).toBeNull();
        await user.click(await findByText('Pipeline'));
        const problem = await findByTestId('pipeline-read-problem');
        expect(problem.getAttribute('data-state')).toBe('unreadable');
    });

    it('a Solution that is not licensed for stages says so in the Pipeline tab', async () => {
        mockStages({ pipelineOk: false, pipelineStatus: 402 });
        const user = userEvent.setup();
        const { findByText, findByTestId } = renderWithClient(<SolutionDetail project={project} onBack={() => {}} />);
        await user.click(await findByText('Pipeline'));
        expect((await findByTestId('pipeline-read-problem')).getAttribute('data-state')).toBe('no_licence');
    });

    it('a pipeline that does not exist for this project (404) has no Pipeline tab', async () => {
        mockStages({ pipelineOk: false, pipelineStatus: 404 });
        const { findByTestId, queryByText } = renderWithClient(<SolutionDetail project={project} onBack={() => {}} />);
        await findByTestId('solution-publish');
        expect(queryByText('Pipeline')).toBeNull();
    });

    it('choosing UAT opens its Status, mirrors ?stage= and hides rename, publish and adding', async () => {
        mockStages();
        const user = userEvent.setup();
        const { findByTestId, queryByTestId } = renderWithClient(<SolutionDetail project={project} onBack={() => {}} />);
        // On Dev the name is a rename button.
        expect((await findByTestId('studio-section-title')).tagName).toBe('BUTTON');

        await user.click(await findByTestId('stage-rail-uat'));
        expect(await findByTestId('stage-status')).toBeTruthy();
        expect((await findByTestId('stage-status-release')).textContent).toBe('Release 7');
        expect(urlStage()).toBe('uat');
        // The stage is read from its own project id.
        expect(globalThis.__authFetch.mock.calls.some(([u]) => String(u).includes('/api/projects/p_uat/resources'))).toBe(true);
        expect((await findByTestId('studio-section-title')).tagName).toBe('H1');
        expect(queryByTestId('solution-publish')).toBeNull();
        expect(queryByTestId('solution-export')).toBeNull();
        expect(queryByTestId('solution-manage-access')).toBeNull();
        expect((await findByTestId('stage-addresses')).textContent).toMatch(/webhook\/abc/);
    });

    it('the stage Content has no add and no remove', async () => {
        mockStages();
        const user = userEvent.setup();
        window.history.replaceState(null, '', '/?stage=uat');
        const { findByRole, findByText, queryByTestId, container } = renderWithClient(<SolutionDetail project={project} onBack={() => {}} currentUserId="u1" />);
        await user.click(await findByRole('radio', { name: /Content/ }));
        expect(await findByText('Check VAT')).toBeTruthy();
        expect(queryByTestId('solution-add-resource')).toBeNull();
        // The row would offer a remove button to its owner on Dev.
        expect(container.querySelectorAll('[data-testid="solution-row"] button').length).toBe(2);
    });

    it('History lists the deployments of that stage', async () => {
        mockStages();
        window.history.replaceState(null, '', '/?stage=uat');
        const user = userEvent.setup();
        const { findByText, findAllByTestId } = renderWithClient(<SolutionDetail project={project} onBack={() => {}} />);
        await user.click(await findByText('History'));
        expect((await findAllByTestId('stage-history-row'))).toHaveLength(1);
        expect(globalThis.__authFetch.mock.calls.some(([u]) => String(u).includes('/api/projects/p1/deployments?stage=uat'))).toBe(true);
    });

    it('a stage the pipeline does not list falls back to Dev', async () => {
        mockStages({ pipeline: { dev: DEV, stages: [UAT], releases: [] } });
        window.history.replaceState(null, '', '/?stage=prd');
        const { findByTestId, queryByTestId } = renderWithClient(<SolutionDetail project={project} onBack={() => {}} />);
        expect(await findByTestId('solution-publish')).toBeTruthy();
        expect(queryByTestId('stage-status')).toBeNull();
    });

    it('a stage-only operator (no Dev role) gets the stage and no Dev option', async () => {
        mockStages({ pipeline: { dev: null, stages: [UAT], releases: null } });
        const { findByTestId, queryByTestId } = renderWithClient(
            <SolutionDetail project={{ id: 'p1', name: 'Quotes' }} onBack={() => {}} initialStage="uat" />,
        );
        expect(await findByTestId('stage-status')).toBeTruthy();
        expect(queryByTestId('stage-rail-dev')).toBeNull();
    });
});

describe('direct execution-identity links for administrators without a project share', () => {
    const project = { id: 'dev', name: '…' };
    const prd = { solutionId: 'dev', solutionName: 'Invoices', stage: 'prd', projectId: 'p_prd', canManageIdentity: true };
    const settings = '/api/projects/dev/stages/prd';
    const pipeline = '/api/projects/dev/pipeline';
    const urls = () => globalThis.__authFetch.mock.calls.map(([url]) => url);

    function setup(stage, readablePipeline) {
        window.history.replaceState(null, '', '/app/studio/solutions/dev?stage=prd&tab=settings');
        globalThis.__authFetch = vi.fn(async url => {
            const ok = body => ({ ok: true, status: 200, json: async () => body });
            if (url === pipeline && readablePipeline) return ok({ dev: null, stages: [{ stage: 'uat', projectId: 'p_uat' }] });
            if (url === settings && stage === 403) return { ok: false, status: 403, json: async () => ({}) };
            if (url === settings && stage) return ok(stage);
            if (url === settings + '/identity') return ok({
                policy: null, settingsVersion: 1, selectable: true, controllers: [], connections: [], versions: {},
            });
            return { ok: false, status: 404, json: async () => ({}) };
        });
        return renderWithClient(<SolutionDetail project={project} onBack={vi.fn()} initialStage="uat" currentUserId="admin" />);
    }

    afterEach(() => {
        licence.packaging = true;
        window.history.replaceState(null, '', '/');
    });

    it.each([false, true])('checks exactly the linked stage when another scope is visible (%s)', async readablePipeline => {
        const user = userEvent.setup();
        const view = setup(prd, readablePipeline);
        expect(await view.findByRole('heading', { name: 'Invoices · Production' })).toBeVisible();
        expect(view.queryByTestId('stage-settings')).not.toBeInTheDocument();
        expect(view.queryByTestId('solution-publish')).not.toBeInTheDocument();
        expect(urls()).toEqual([pipeline, settings]);
        await user.click(view.getByRole('button', { name: 'Manage execution permissions' }));
        expect(await view.findByText('Use an organisation identity for this stage')).toBeVisible();
        expect(urls()).toEqual([pipeline, settings, settings + '/identity']);
    });

    it.each([null, 403, { ...prd, canManageIdentity: false }, { ...prd, stage: 'uat' }, { ...prd, solutionId: 'other' }])(
        'refuses a missing or mismatched stage response %j', async response => {
            const view = setup(response);
            expect(await view.findByRole('alert')).toHaveTextContent('Could not open this stage');
            expect(view.queryByRole('button', { name: 'Manage execution permissions' })).not.toBeInTheDocument();
            expect(urls()).toEqual([pipeline, settings]);
        },
    );

    it('does not request identity permissions without Solution packaging', async () => {
        licence.packaging = false;
        const view = setup(prd);
        expect(await view.findByRole('alert')).toHaveTextContent('requires Solution packaging');
        expect(urls()).toEqual([pipeline]);
    });
});

describe('the Settings tab', () => {
    const DEV = { aheadOf: null, checks: { blocked: false, count: 0 } };
    const row = (stage, projectId) => ({
        stage, projectId, currentRelease: { id: 'rel_7', seq: 7 }, previousRelease: null, lastDeployment: null,
        pending: null, bindingsPending: false, enabled: true, role: 'owner',
    });
    const SETTINGS = {
        stage: 'uat', projectId: 'p_uat', settingsVersion: 2, enabled: true, paused: false, newPartsActive: true,
        runAs: { userId: 'u1', name: 'Olga' }, requiresApproval: false, approvalPolicy: null, rollbackNeedsApproval: false,
        bindingsPending: false, currentRelease: { id: 'rel_7', seq: 7 }, role: 'owner', parts: [], inbound: [],
    };
    function mockSettings() {
        globalThis.__authFetch = vi.fn(async (url) => {
            const ok = (body) => ({ ok: true, status: 200, json: async () => body });
            if (url.endsWith('/pipeline')) return ok({ dev: DEV, stages: [row('uat', 'p_uat'), row('prd', 'p_prd')], releases: [] });
            if (url.endsWith('/stages/uat')) return ok(SETTINGS);
            if (url.endsWith('/stages/uat/requirements')) return ok({ release: { id: 'rel_7', seq: 7 }, requirements: [] });
            if (url.endsWith('/stages/uat/variables')) return ok({ variables: [], values: [] });
            if (url.endsWith('/api/projects/p1/variables')) return ok({ variables: [] });
            if (url.includes('/resources')) return ok({ role: 'owner', notebooks: [], apps: [], automations: [], webpages: [], approvals: [] });
            if (url.includes('/graph')) return ok({ nodes: [], edges: [], externals: [], problems: [], unavailable: [], complete: true });
            if (url.includes('/completeness')) return ok(CLEAN);
            if (url.includes('/package/blueprints')) return ok({ blueprints: [] });
            if (url.includes('/members')) return ok({ ownerId: 'u1', members: [] });
            return ok({});
        });
    }
    const project = { id: 'p1', name: 'Quotes', permission: 'owner', installedFromBlueprintId: null, update: null };
    afterEach(() => window.history.replaceState(null, '', '/'));

    it('Settings is a tab on a stage, not on Dev', async () => {
        mockSettings();
        const user = userEvent.setup();
        const { findByRole, findByTestId, queryByRole } = renderWithClient(<SolutionDetail project={project} onBack={() => {}} currentUserId="u1" />);
        await findByTestId('stage-rail');
        expect(queryByRole('radio', { name: /Settings/ })).toBeNull();
        await user.click(await findByTestId('stage-rail-uat'));
        await user.click(await findByRole('radio', { name: /Settings/ }));
        expect(await findByTestId('stage-settings')).toBeTruthy();
        // The settings of the STAGE are read, by the Dev id and the stage name.
        expect(globalThis.__authFetch.mock.calls.some(([u]) => String(u) === '/api/projects/p1/stages/uat')).toBe(true);
    });

    it('?tab=settings opens it, which is where the managed-part banners link to', async () => {
        mockSettings();
        window.history.replaceState(null, '', '/?stage=uat&tab=settings');
        const { findByTestId } = renderWithClient(<SolutionDetail project={project} onBack={() => {}} currentUserId="u1" />);
        expect(await findByTestId('stage-settings')).toBeTruthy();
    });

    it('Dev has no stage settings, and its Pipeline tab hosts the variable declarations', async () => {
        mockSettings();
        const user = userEvent.setup();
        const { findByText, findByTestId, queryByTestId } = renderWithClient(<SolutionDetail project={project} onBack={() => {}} currentUserId="u1" />);
        await user.click(await findByText('Pipeline'));
        expect(await findByTestId('variable-declarations')).toBeTruthy();
        expect(queryByTestId('stage-settings')).toBeNull();
    });
});

describe('removing a part from the Content tab', () => {
    const project = { id: 'p1', name: 'Quotes', permission: 'owner', installedFromBlueprintId: null, update: null };
    const RES = { role: 'owner', notebooks: [], apps: [], automations: [{ id: 'r1', name: 'Check VAT', userId: 'u1', isActive: true }], webpages: [], approvals: [] };

    it('says so when the server refuses, and keeps the row', async () => {
        const user = userEvent.setup();
        globalThis.__authFetch = vi.fn(async (url, init) => {
            const ok = (body) => ({ ok: true, status: 200, json: async () => body });
            if (init?.method === 'PUT') return { ok: false, status: 403, json: async () => ({ error: 'Not allowed' }) };
            if (url.includes('/resources')) return ok(RES);
            if (url.includes('/completeness')) return ok(CLEAN);
            if (url.includes('/graph')) return ok({ nodes: [], edges: [], externals: [], problems: [], unavailable: [], complete: true });
            if (url.includes('/members')) return ok({ ownerId: 'u1', members: [] });
            if (url.includes('/package/blueprints')) return ok({ blueprints: [] });
            return ok({});
        });
        const { findByRole, findByTestId, findByText } = renderWithClient(<SolutionDetail project={project} onBack={() => {}} currentUserId="u1" />);
        await findByText('Check VAT');
        await user.click(await findByRole('button', { name: /: Check VAT$/ }));
        expect((await findByTestId('solution-remove-error')).textContent).toMatch(/Not allowed/);
        expect(await findByText('Check VAT')).toBeTruthy();
    });
});

describe('the Overview activity band', () => {
    it('a failed activity read does not read as "Nothing here yet."', async () => {
        const base = globalThis.__authFetch;
        globalThis.__authFetch = vi.fn(async (url, init) => (
            url.includes('/activity')
                ? { ok: false, status: 500, json: async () => ({ error: 'boom' }) }
                : base(url, init)
        ));
        const { findByText, findAllByText, queryByText } = renderWithClient(
            <SolutionDetail project={{ id: 'p1', name: 'Quotes', permission: 'owner', installedFromBlueprintId: null, update: null }} onBack={() => {}} />,
        );
        await userEvent.setup().click(await findByText('Overview'));
        await findByText('Recent activity');
        await waitFor(() => expect(globalThis.__authFetch.mock.calls.some(([u]) => u.includes('/activity'))).toBe(true));
        expect((await findAllByText(/Could not load this section/)).length).toBeGreaterThan(0);
        expect(queryByText('Nothing here yet.')).toBeNull();
    });
});
