/**
 * Render smoke for the Learning Center page: the product's page header with its
 * parts as tabs (no second sidebar); the home in its order (continue, role,
 * first steps, examples, every course); the hero and the curriculum map; a course
 * opens as a page with an address of its own; the Review and Achievements tabs
 * render; the search narrows the map; "Play" dispatches the player event with
 * the course id and "Beside the app" adds the docked layout.
 *
 * Network is stubbed at authFetch: /ai/user-settings answers with a progress
 * blob (one lesson mastered), the catalog and achievements answer empty so
 * the bundled catalog and the client-side badge math carry the screen.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

vi.mock('@/utils/helpers', () => ({ API_BASE: '', authFetch: vi.fn() }));
vi.mock('@/components/licensing/LicenseContext', () => ({
    useLicenseContext: () => ({ hasFeature: () => true }),
}));
vi.mock('@/api/catalogClient', () => ({ fetchCatalog: vi.fn(async () => null) }));
vi.mock('@/api/achievements', () => ({
    fetchAchievements: vi.fn(async () => ({
        badges: [],
        certificates: [
            { certificateId: 'cert-foundations', title: 'Bee Flow AI Certified — Foundations', level: 'Foundations', eligible: false, issued: false, isPublic: false, progress: { done: 0, total: 2 } },
            { certificateId: 'cert-builder', title: 'Bee Flow AI Certified — Agent Builder', level: 'Agent Builder', eligible: false, issued: false, isPublic: false, progress: { done: 0, total: 2 } },
            { certificateId: 'cert-practitioner', title: 'Bee Flow AI Practitioner', level: 'Practitioner', eligible: false, issued: false, isPublic: false, progress: { done: 0, total: 4 } },
        ],
        version: '2026.1',
    })),
    issueCertificate: vi.fn(),
    fetchAssetObjectUrl: vi.fn(),
    downloadAsset: vi.fn(),
}));
vi.mock('@/components/onboarding/actionChecks', async (importOriginal) => {
    const mod = await importOriginal<typeof import('@/components/onboarding/actionChecks')>();
    return { ...mod, runActionCheck: vi.fn(async () => ({ passes: {}, allPassed: false, error: null })) };
});

// A small fixture library: the generated one changes with the curriculum. The ids are real ones, so their copy is in the dictionary.
vi.mock('@/components/onboarding/generated/scenarios', () => ({
    SCENARIOS: [
        { id: 'mail-thread-to-actions', role: 'builder', surface: 'chat', lessonId: 'prompt-structure', try: { kind: 'chat' } },
        { id: 'invoice-fields-automation', role: 'builder', surface: 'automations', try: { kind: 'route', path: '/app/studio/automations' } },
        { id: 'fill-a-word-template', role: 'everyday', surface: 'documents', try: { kind: 'route', path: '/app/documents' } },
        { id: 'year-end-files-app', role: 'builder', surface: 'apps', gate: { permission: 'manage_apps' }, try: { kind: 'route', path: '/app/studio/apps' } },
    ],
    SURFACE_LESSONS: { chat: [], documents: [], agents: [], automations: [], apps: [], meetings: [], knowledge: [], admin: [] },
}));

import LearnPage from './LearnPage';
import { takeComposerHandoff } from '@/components/chat/composerHandoff';
import { LESSON_PLAYER_OPEN_EVENT } from '@/components/onboarding/lessons';
import { withQueryClient } from '@/test/queryWrapper';
import { authFetch } from '@/utils/helpers';

const USER = { id: 'u1', role: 'admin', permissions: ['manage_agents', 'manage_skills', 'manage_knowledge', 'manage_users'] };

function jsonResponse(body: unknown) {
    return { ok: true, status: 200, json: async () => body };
}

beforeEach(() => {
    window.localStorage.clear();
    window.history.replaceState(null, '', '/app/learn');
    (authFetch as Mock).mockReset();
    (authFetch as Mock).mockImplementation(async (url) => {
        if (String(url).includes('/ai/user-settings')) {
            return jsonResponse({
                learningPath: 'builder',
                learningProgress: {
                    'getting-started': { completedAt: '2026-09-01T10:00:00Z', masteredAt: '2026-09-01T10:00:00Z' },
                },
            });
        }
        return jsonResponse({});
    });
});

describe('LearnPage', () => {
    it('mounts the header, the hero and the curriculum map, and no list of courses beside them', async () => {
        render(withQueryClient(<LearnPage user={USER} />));
        expect(screen.getByRole('heading', { level: 1, name: 'Learning Center' })).toBeTruthy();
        expect(screen.queryByRole('complementary')).toBeNull();
        expect(await screen.findByTestId('learning-hero')).toBeTruthy();
        expect(screen.getByTestId('curriculum-map')).toBeTruthy();
        // One column per learning path (plus a trailing column for any course no
        // path claims) and the capstone as a full-width end station.
        expect(screen.getAllByTestId('curriculum-column').length).toBeGreaterThanOrEqual(3);
        expect(screen.getByTestId('capstone-station')).toBeTruthy();
        // The learner's path is the first column (server said 'builder').
        await waitFor(() => {
            const first = screen.getAllByTestId('curriculum-column')[0];
            expect(within(first).getByText('Build agents & automations')).toBeTruthy();
        });
        // The hero continues with the first incomplete lesson in path order.
        expect(screen.getByTestId('learning-continue')).toBeTruthy();
    });

    it('"Play" opens the player with the course id; "Beside the app" docks it', async () => {
        const user = userEvent.setup();
        const seen: { courseId?: string; layout?: string | null }[] = [];
        const onOpen = (e: Event) => seen.push((e as CustomEvent).detail);
        window.addEventListener(LESSON_PLAYER_OPEN_EVENT, onOpen);
        render(withQueryClient(<LearnPage user={USER} />));
        await user.click(await screen.findByTestId('learning-continue'));
        expect(seen[0].courseId).toBeTruthy();
        expect(seen[0].layout).toBeNull();
        await user.click(screen.getByText('Beside the app'));
        expect(seen[1].layout).toBe('docked');
        window.removeEventListener(LESSON_PLAYER_OPEN_EVENT, onOpen);
    });

    it('a course opens as its own screen with a lessons table, and back returns to the map', async () => {
        const user = userEvent.setup();
        render(withQueryClient(<LearnPage user={USER} />));
        // Wait for the server-hydrated path to settle the columns first: the
        // pre-hydration paint expands a different path column, and grabbing a
        // row before the reorder captures an element the collapse then
        // unmounts — a click on a detached node reaches no handler.
        await waitFor(() => {
            const first = screen.getAllByTestId('curriculum-column')[0];
            expect(within(first).getByText('Build agents & automations')).toBeTruthy();
        });
        const station = (await screen.findAllByTestId('course-station'))[0];
        await user.click(station);
        expect(await screen.findByTestId('course-view')).toBeTruthy();
        expect(screen.getAllByTestId('lesson-row').length).toBeGreaterThan(0);
        // A row expands in place, showing only the numbered steps (round 3 —
        // the "what counts" and "help on the way" columns were the same text
        // for every lesson in the product, so they are a line, not a panel).
        expect(screen.queryByTestId('lesson-steps')).toBeNull();
        await user.click(screen.getAllByLabelText('Lesson details')[0]);
        expect(screen.getByTestId('lesson-steps')).toBeTruthy();
        expect(window.location.pathname).toMatch(/^\/app\/learn\/course-/);
        await user.click(screen.getAllByRole('button', { name: 'Learning Center' })[0]);
        expect(await screen.findByTestId('curriculum-map')).toBeTruthy();
        expect(window.location.pathname).toBe('/app/learn');
    });

    it('the curriculum map opens as category tiles: one path expanded, the rest behind their tile (BFSF-473)', async () => {
        const user = userEvent.setup();
        render(withQueryClient(<LearnPage user={USER} />));
        await screen.findByTestId('learning-hero');
        // The server's path ('builder') puts its column first, once the settings are in.
        await waitFor(() => expect(within(screen.getAllByTestId('curriculum-column')[0]).getByText('Build agents & automations')).toBeTruthy());
        // Every category renders as one large tile — never more than one list open.
        const tiles = screen.getAllByTestId('curriculum-tile');
        expect(tiles.length).toBeGreaterThanOrEqual(3);
        expect(tiles.filter((tile) => tile.getAttribute('aria-expanded') === 'true').length).toBe(1);
        // The learner's own path (builder, first column) is the one that starts open.
        const firstCol = screen.getAllByTestId('curriculum-column')[0];
        expect(within(firstCol).getAllByTestId('course-station').length).toBeGreaterThan(0);
        // A collapsed category shows its tile but no course rows; clicking opens it
        // and closes the previous one (accordion).
        const secondCol = screen.getAllByTestId('curriculum-column')[1];
        expect(within(secondCol).queryByTestId('course-station')).toBeNull();
        await user.click(within(secondCol).getByTestId('curriculum-tile'));
        expect(within(secondCol).getAllByTestId('course-station').length).toBeGreaterThan(0);
        expect(within(firstCol).queryByTestId('course-station')).toBeNull();
    });

    it('the Review and Achievements tabs render, each at its own address', async () => {
        const user = userEvent.setup();
        render(withQueryClient(<LearnPage user={USER} />));
        await screen.findByTestId('learning-hero');
        await user.click(screen.getByRole('tab', { name: 'Achievements' }));
        expect(await screen.findByTestId('achievements-view')).toBeTruthy();
        expect(window.location.pathname).toBe('/app/learn/achievements');
        // Every badge is a row here — one per course the learner can see.
        expect(screen.getAllByTestId('badge-row').length).toBeGreaterThanOrEqual(9);
        expect(screen.getAllByTestId('certificate-row').length).toBe(3);
        await user.click(screen.getByRole('tab', { name: /^Review/ }));
        expect(await screen.findByTestId('review-view')).toBeTruthy();
    });

    it('opens the part the address names, so a link and a reload land there', async () => {
        window.history.replaceState(null, '', '/app/learn/achievements');
        render(withQueryClient(<LearnPage user={USER} />));
        expect(await screen.findByTestId('achievements-view')).toBeTruthy();
    });

    it('searches courses by name, badge or lesson, and narrows to what can be started', async () => {
        const user = userEvent.setup();
        render(withQueryClient(<LearnPage user={USER} />));
        await screen.findByTestId('learning-hero');
        await user.type(screen.getByRole('searchbox'), 'prompt engineering');
        expect(screen.queryByTestId('curriculum-map')).toBeNull();
        expect(within(screen.getByTestId('curriculum-found')).getByText('Prompt Engineering')).toBeTruthy();
        await user.clear(screen.getByRole('searchbox'));
        await user.type(screen.getByRole('searchbox'), 'zzzz');
        expect(screen.getByText('No course matches.')).toBeTruthy();
        await user.clear(screen.getByRole('searchbox'));
        await user.click(screen.getByRole('button', { name: 'Available' }));
        expect(within(screen.getByTestId('curriculum-found')).getAllByTestId('course-station').every((row) => row.dataset.state !== 'locked')).toBe(true);
    });

    it('lays the home out in order: continue, role, first steps, examples, every course', async () => {
        render(withQueryClient(<LearnPage user={USER} />));
        await screen.findByTestId('learning-hero');
        await screen.findByTestId('learn-role-chosen');
        const order = ['continue', 'role', 'first-steps', 'examples', 'courses'].map((id) => screen.getByTestId(`learn-section-${id}`));
        order.slice(1).forEach((section, i) => {
            expect(order[i].compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        });
        // The courses' search sits with the courses.
        expect(within(screen.getByTestId('learn-section-courses')).getByRole('searchbox')).toBeTruthy();
    });

    it('the role the server knows is one line with a way to change it; the first steps are that role\'s, with how far along', async () => {
        render(withQueryClient(<LearnPage user={USER} />));
        expect((await screen.findByTestId('learn-role-chosen')).dataset.role).toBe('builder');
        expect(screen.queryByTestId('learn-role-choice')).toBeNull();
        const steps = screen.getAllByTestId('first-step');
        expect(steps.length).toBeGreaterThanOrEqual(6);
        expect(screen.getByTestId('first-steps-progress').textContent).toMatch(new RegExp(`0/${steps.length} done`));
        expect(screen.getByText('Create an agent of your own')).toBeTruthy();
    });

    it('asks for a role once, as three choices, and saves the pick with the learner\'s settings', async () => {
        const user = userEvent.setup();
        (authFetch as Mock).mockImplementation(async (url) => jsonResponse(String(url).includes('/ai/user-settings') ? { learningProgress: {} } : {}));
        render(withQueryClient(<LearnPage user={USER} />));
        const choice = await screen.findByTestId('learn-role-choice');
        expect(within(choice).getAllByRole('button')).toHaveLength(3);
        await user.click(within(choice).getByRole('button', { name: /Administrator/ }));
        expect((await screen.findByTestId('learn-role-chosen')).dataset.role).toBe('admin');
        const saved = (authFetch as Mock).mock.calls.find(([url, init]) => String(url).includes('/ai/user-settings') && init?.method === 'POST');
        expect(JSON.parse(saved?.[1].body)).toEqual({ learningPath: 'admin' });
    });

    it('shows the examples of the learner\'s role that they may see, and filters by role', async () => {
        const user = userEvent.setup();
        render(withQueryClient(<LearnPage user={USER} />));
        await screen.findByTestId('learn-role-chosen');
        const ids = () => screen.queryAllByTestId('scenario-card').map((c) => c.dataset.scenario);
        // Builder first; the app example needs manage_apps, which this learner lacks.
        expect(ids()).toEqual(['mail-thread-to-actions', 'invoice-fields-automation']);
        await user.click(within(screen.getByTestId('examples-filters')).getByRole('button', { name: 'All roles' }));
        expect(ids()).toEqual(['mail-thread-to-actions', 'invoice-fields-automation', 'fill-a-word-template']);
    });

    it('"Try it" on a chat example opens a new chat with the prompt typed in, not sent; a route example goes to its page', async () => {
        const user = userEvent.setup();
        render(withQueryClient(<LearnPage user={USER} />));
        await screen.findByTestId('learn-role-chosen');
        const card = (id: string) => screen.getAllByTestId('scenario-card').find((c) => c.dataset.scenario === id) as HTMLElement;
        await user.click(within(card('invoice-fields-automation')).getByTestId('scenario-try'));
        expect(window.location.pathname).toBe('/app/studio/automations');
        await user.click(within(card('mail-thread-to-actions')).getByTestId('scenario-try'));
        expect(window.location.pathname).toBe('/app');
        expect(takeComposerHandoff()?.text).toMatch(/^Below is a mail thread/);
    });
});
