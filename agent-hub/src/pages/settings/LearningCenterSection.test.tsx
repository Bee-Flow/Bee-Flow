/**
 * Render smoke for the Learning Center: the product's page header with its
 * parts as tabs (no second sidebar), the hero and the curriculum map; a course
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

vi.mock('../../utils/helpers', () => ({ API_BASE: '', authFetch: vi.fn() }));
vi.mock('../../components/licensing/LicenseContext', () => ({
    useLicenseContext: () => ({ hasFeature: () => true }),
}));
vi.mock('../../api/catalogClient', () => ({ fetchCatalog: vi.fn(async () => null) }));
vi.mock('../../api/achievements', () => ({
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
vi.mock('../../components/onboarding/actionChecks', async (importOriginal) => {
    const mod = await importOriginal<typeof import('../../components/onboarding/actionChecks')>();
    return { ...mod, runActionCheck: vi.fn(async () => ({ passes: {}, allPassed: false, error: null })) };
});

import LearningCenterSection from './LearningCenterSection';
import { LESSON_PLAYER_OPEN_EVENT } from '../../components/onboarding/lessons';
import { withQueryClient } from '../../test/queryWrapper';
import { authFetch } from '../../utils/helpers';

const USER = { id: 'u1', role: 'admin', permissions: ['manage_agents', 'manage_skills', 'manage_knowledge', 'manage_users'] };

function jsonResponse(body: unknown) {
    return { ok: true, status: 200, json: async () => body };
}

beforeEach(() => {
    window.localStorage.clear();
    window.history.replaceState(null, '', '/app/settings/learning');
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

describe('LearningCenterSection — redesigned shell', () => {
    it('mounts the header, the hero and the curriculum map, and no list of courses beside them', async () => {
        render(withQueryClient(<LearningCenterSection user={USER} />));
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
        render(withQueryClient(<LearningCenterSection user={USER} />));
        await user.click(await screen.findByTestId('learning-continue'));
        expect(seen[0].courseId).toBeTruthy();
        expect(seen[0].layout).toBeNull();
        await user.click(screen.getByText('Beside the app'));
        expect(seen[1].layout).toBe('docked');
        window.removeEventListener(LESSON_PLAYER_OPEN_EVENT, onOpen);
    });

    it('a course opens as its own screen with a lessons table, and back returns to the map', async () => {
        const user = userEvent.setup();
        render(withQueryClient(<LearningCenterSection user={USER} />));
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
        expect(window.location.pathname).toMatch(/^\/app\/settings\/learning\/course-/);
        await user.click(screen.getAllByRole('button', { name: 'Learning Center' })[0]);
        expect(await screen.findByTestId('curriculum-map')).toBeTruthy();
        expect(window.location.pathname).toBe('/app/settings/learning');
    });

    it('the curriculum map opens as category tiles: one path expanded, the rest behind their tile (BFSF-473)', async () => {
        const user = userEvent.setup();
        render(withQueryClient(<LearningCenterSection user={USER} />));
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
        render(withQueryClient(<LearningCenterSection user={USER} />));
        await screen.findByTestId('learning-hero');
        await user.click(screen.getByRole('tab', { name: 'Achievements' }));
        expect(await screen.findByTestId('achievements-view')).toBeTruthy();
        expect(window.location.pathname).toBe('/app/settings/learning/achievements');
        // Every badge is a row here — one per course the learner can see.
        expect(screen.getAllByTestId('badge-row').length).toBeGreaterThanOrEqual(9);
        expect(screen.getAllByTestId('certificate-row').length).toBe(3);
        await user.click(screen.getByRole('tab', { name: /^Review/ }));
        expect(await screen.findByTestId('review-view')).toBeTruthy();
    });

    it('opens the part the address names, so a link and a reload land there', async () => {
        window.history.replaceState(null, '', '/app/settings/learning/achievements');
        render(withQueryClient(<LearningCenterSection user={USER} />));
        expect(await screen.findByTestId('achievements-view')).toBeTruthy();
    });

    it('searches courses by name, badge or lesson, and narrows to what can be started', async () => {
        const user = userEvent.setup();
        render(withQueryClient(<LearningCenterSection user={USER} />));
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
});
