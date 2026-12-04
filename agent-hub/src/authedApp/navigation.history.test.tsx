/**
 * The navigation contract, part two: the navigation call and Back/Forward.
 *
 * For every row of INVENTORY (navigationInventory.ts) that a navigation call
 * reaches: from the home page, the call (the `onNavigate` the app hands its
 * pages) writes the row's address and shows its page; Back returns to the home
 * page and Forward to the page again, both through popstate. Then the history
 * edges. Part one (navigation.deepLinks.test.tsx) is the cold load.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { COLD, HOME, MEMBER, QUICK, WAIT, back, bootAt, expectAt, expectShows, forward, onAPhone } from './navigationHarness';
import { APP_ID, INVENTORY, landing } from './navigationInventory';

afterEach(() => { vi.unstubAllGlobals(); });

describe('the navigation call writes the address; Back and Forward return', () => {
    // The first boot of the file and the first row of each page family may also be the first to
    // compile their modules (see COLD).
    const loaded = new Set<string>();
    for (const row of INVENTORY.filter(r => r.nav && r.url !== '/app')) {
        const fails = row.fails?.nav;
        const coldBoot = loaded.size === 0;
        const first = !loaded.has(row.page);
        loaded.add(row.page);
        const wait = fails ? QUICK : first ? COLD : WAIT;
        const target = row.navUrl ?? landing(row);
        (fails ? it.fails : it)(`navigateToPage('${row.nav}') → ${target}${fails ? ` (fails: ${fails})` : ''}`, async () => {
            const app = await bootAt('/app', HOME, {}, coldBoot ? COLD : WAIT);
            app.navigate(row.nav!);
            await expectAt(target, wait);
            await expectShows(row.shows, wait);
            await back();
            await expectAt('/app', wait);
            await expectShows(HOME, wait);
            await forward();
            await expectAt(target, wait);
            await expectShows(row.shows, wait);
        }, wait === COLD || coldBoot ? COLD.timeout * 2 : undefined);
    }
});

describe('the history edges', () => {
    it("'home' from another page writes /app, and Back returns", async () => {
        const app = await bootAt('/app/cowork', { testId: 'cowork-page' });
        app.navigate('home');
        await expectAt('/app');
        await expectShows(HOME);
        await back();
        await expectAt('/app/cowork');
        await expectShows({ testId: 'cowork-page' });
    });

    it('a page of Cowork opened from the Cowork home has its own address; Back returns to the home, Forward to the page', async () => {
        await bootAt('/app/cowork', { testId: 'cowork-page' });
        const user = userEvent.setup();
        await user.click(await within(screen.getByRole('main')).findByRole('button', { name: 'More' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Cowork preferences' }));
        await expectAt('/app/cowork/preferences');
        await expectShows({ testId: 'cowork-settings-panel' });
        expect(screen.queryByRole('dialog')).toBeNull();
        await back();
        await expectAt('/app/cowork');
        await waitFor(() => expect(screen.queryByTestId('cowork-settings-panel')).toBeNull());
        expect(screen.getByTestId('library-page')).toBeVisible();
        await forward();
        await expectAt('/app/cowork/preferences');
        await expectShows({ testId: 'cowork-settings-panel' });
    });

    it('a page key with no route writes "/" and shows the home page', async () => {
        const app = await bootAt('/app/cowork', { testId: 'cowork-page' });
        app.navigate('no-such-page');
        await expectAt('/');
        await expectShows(HOME);
    });

    it('Back and Forward move between two pages, not only to and from home', async () => {
        const app = await bootAt('/app/settings', { current: 'settings-nav-preferences' });
        app.navigate('studio/knowledge/kb1');
        await expectShows({ testId: 'kb-detail-page' });
        await back();
        await expectAt('/app/settings');
        await expectShows({ current: 'settings-nav-preferences' });
        await forward();
        await expectAt('/app/studio/knowledge/kb1');
        await expectShows({ testId: 'kb-detail-page' });
    });

    it('a member navigating to the admin dashboard gets its address and the access-denied page', async () => {
        const app = await bootAt('/app', HOME, { user: MEMBER });
        app.navigate('admin');
        await expectAt('/app/admin');
        await expectShows({ testId: 'admin-access-denied-whole' });
    });

    it('Back and Forward move between admin pages and the chat, the sidebar staying put', async () => {
        const app = await bootAt('/app/admin/ai-config', { testId: 'admin-tab-ai-config' });
        const shell = screen.getByTestId('sidebar-shell');
        app.navigate('admin/modules');
        await expectShows({ testId: 'admin-tab-modules' });
        await userEvent.click(screen.getByTestId('workspace-switch-chats'));
        await expectAt('/app');
        await expectShows(HOME);
        await back();
        await expectAt('/app/admin/modules');
        await expectShows({ testId: 'admin-tab-modules' });
        await back();
        await expectAt('/app/admin/ai-config');
        await expectShows({ testId: 'admin-tab-ai-config' });
        // One hub all along: the sidebar was never mounted again.
        expect(screen.getByTestId('sidebar-shell')).toBe(shell);
        await forward();
        await expectAt('/app/admin/modules');
        await expectShows({ testId: 'admin-tab-modules' });
    });

    it('on a phone, navigating to a desktop-only page stays home', async () => {
        onAPhone();
        const app = await bootAt('/app/cowork', { testId: 'cowork-page' });
        app.navigate('admin');
        await expectAt('/app');
        await expectShows(HOME);
    });

    it('inside Nextcloud, Back between an embedded app\'s screens stays in the app', async () => {
        const root = `/exapps/bee_flow/?ncStudioApp=${APP_ID}`;
        await bootAt(root, { text: 'This app is not available to you' });
        window.history.pushState(null, '', `${root}&screen=2`);
        await back();
        await expectAt(root);
        await expectShows({ text: 'This app is not available to you' });
    });
});
