import { describe, it, expect } from 'vitest';
import { Users } from 'lucide-react';
import type { AdminMenuPage } from './adminPages';
import { adminAddress } from './useAdminMenu';

const page = (id: string): AdminMenuPage => ({ id, label: id, icon: Users, side: 'org', group: 'organisation', tabs: [{ id, label: id, icon: Users }] });
const BARE = { seg1: '', seg2: '', seg3: '' };

describe('adminAddress', () => {
    const two = [page('people'), page('access')];

    it('keeps an address that names a tab, also one reached through an old address', () => {
        expect(adminAddress({ seg1: 'people', seg2: 'groups' }, two)).toEqual({ path: { seg1: 'people', seg2: 'groups' }, overview: false });
        expect(adminAddress({ seg1: 'security', seg2: 'users' }, two)).toEqual({ path: { seg1: 'security', seg2: 'users' }, overview: false });
    });

    it('opens the overview for the bare address and for a name no tab has', () => {
        expect(adminAddress({}, two)).toEqual({ path: BARE, overview: true });
        expect(adminAddress({ seg1: 'no-such-tab', seg2: 'x' }, two)).toEqual({ path: BARE, overview: true });
    });

    it('opens the only page when the viewer has one page', () => {
        const only = [page('organisation/projects')];
        expect(adminAddress({}, only)).toEqual({ path: { seg1: 'organisation', seg2: 'projects', seg3: '' }, overview: false });
        expect(adminAddress({ seg1: 'no-such-tab' }, only)).toEqual({ path: { seg1: 'organisation', seg2: 'projects', seg3: '' }, overview: false });
    });

    it('has no overview without a page', () => {
        expect(adminAddress({ seg1: 'no-such-tab' }, [])).toEqual({ path: BARE, overview: false });
    });
});
