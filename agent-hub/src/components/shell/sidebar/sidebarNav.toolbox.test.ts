// The sidebar's Toolbox row (sidebarNav.buildToolboxNav) and who gets its
// Webpages part (useToolboxWebpages): the row shows for someone with an app,
// a form or a webpage to open, or who may make webpages.
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildToolboxNav, TOOLBOX_GROUP_LIMIT, type NavItem, type SidebarWebpage } from './sidebarNav';
import { useToolboxWebpages } from './useToolboxWebpages';

const listMock = vi.hoisted(() => ({ data: undefined as SidebarWebpage[] | undefined, enabled: [] as boolean[] }));
vi.mock('@/api/queries/webpagesShell', () => ({
    useWebpagesListQuery: (enabled: boolean) => {
        listMock.enabled.push(enabled);
        return { data: enabled ? listMock.data : undefined, isSuccess: enabled && !!listMock.data };
    },
}));
vi.mock('@/utils/scopedStorage', () => ({ default: { getItem: () => null, setItem: () => {} } }));

const t = (_key: string, fallback?: string) => fallback ?? '';
const PAGES: SidebarWebpage[] = [
    { id: 'w1', name: 'Quote status', updatedAt: '2026-11-01T10:00:00Z' },
    { id: 'w2', name: 'Intake form', updatedAt: '2026-11-20T10:00:00Z', tagline: 'Start an order' },
];
const keys = (items: NavItem[] | undefined) => (items || []).map((i) => i.key);

describe('the Toolbox row', () => {
    it('is absent for someone with nothing in it', () => {
        expect(buildToolboxNav({ t, onNavigate: vi.fn(), publishedApps: null, publishedForms: null, webpages: null })).toBeNull();
    });

    it('is there for someone who may make webpages, before they made one: the row opens the Webpages tab', () => {
        const onNavigate = vi.fn();
        const row = buildToolboxNav({ t, onNavigate, publishedApps: null, publishedForms: null, webpages: { rows: [], canCreate: true } });
        expect(row?.label).toBe('Apps');
        const [group] = row?.flyout?.groups || [];
        expect(keys(group.children)).toEqual(['webpages-new']);
        expect(group.children[0].label).toBe('Describe a page and Bee builds it');
        row?.onClick?.();
        expect(onNavigate).toHaveBeenCalledWith('webpages');
    });

    it('lists the webpages most recently changed first, by name only, each opening its own view', () => {
        const onNavigate = vi.fn();
        const row = buildToolboxNav({ t, onNavigate, publishedApps: null, publishedForms: null, webpages: { rows: PAGES, canCreate: false } });
        const children = row?.flyout?.groups?.[0].children || [];
        expect(keys(children)).toEqual(['webpage-w2', 'webpage-w1']);
        expect(children.every((c) => !c.desc)).toBe(true);
        children[0].onClick?.();
        expect(onNavigate).toHaveBeenCalledWith('webpages/w2');
    });

    it('keeps each kind short and puts "Show all" beside its heading', () => {
        const onNavigate = vi.fn();
        const apps = Array.from({ length: 7 }, (_, i) => ({ id: `a${i}`, name: `App ${i}` }));
        const row = buildToolboxNav({ t, onNavigate, publishedApps: apps, publishedForms: null, webpages: null });
        const [group] = row?.flyout?.groups || [];
        expect(group.children).toHaveLength(TOOLBOX_GROUP_LIMIT);
        expect(group.all?.label).toBe('Show all');
        expect(group.all?.ariaLabel).toBe('Show all: Applications');
        group.all?.onClick();
        expect(onNavigate).toHaveBeenCalledWith('apps');
    });

    it('puts apps, forms and webpages under a heading each, and opens the first kind they have', () => {
        const onNavigate = vi.fn();
        const row = buildToolboxNav({
            t, onNavigate,
            publishedApps: [{ id: 'a1', name: 'Quote intake' }],
            publishedForms: null,
            webpages: { rows: PAGES, canCreate: true },
        });
        expect(row?.flyout?.groups?.map((g) => g.label)).toEqual(['Applications', 'Webpages']);
        row?.onClick?.();
        expect(onNavigate).toHaveBeenCalledWith('apps');
    });

    it.each(['toolbox', 'apps', 'forms', 'webpages', 'appRun', 'formView'])('is the current row on %s', (page) => {
        const row = buildToolboxNav({ t, onNavigate: vi.fn(), currentPage: page, publishedApps: null, publishedForms: null, webpages: { rows: [], canCreate: true } });
        expect(row?.active).toBe(true);
    });
});

describe('the webpages behind the Toolbox row', () => {
    beforeEach(() => { listMock.data = undefined; listMock.enabled = []; });
    const yes = () => true;
    const no = () => false;

    it('offers them to someone who may make webpages, with none yet', () => {
        listMock.data = [];
        const { result } = renderHook(() => useToolboxWebpages({ can: yes, hasLicenseFeature: yes, hasPermission: yes, isMobile: false }));
        expect(result.current).toEqual({ rows: [], canCreate: true });
    });

    it('offers a reader only what is shared with them, and nothing when there is nothing', () => {
        listMock.data = PAGES;
        const reader = renderHook(() => useToolboxWebpages({ can: yes, hasLicenseFeature: yes, hasPermission: no, isMobile: false }));
        expect(reader.result.current).toEqual({ rows: PAGES, canCreate: false });
        listMock.data = [];
        const empty = renderHook(() => useToolboxWebpages({ can: yes, hasLicenseFeature: yes, hasPermission: no, isMobile: false }));
        expect(empty.result.current).toBeNull();
    });

    it('asks nothing without the webpages licence, and nothing on a phone', () => {
        const unlicensed = renderHook(() => useToolboxWebpages({ can: yes, hasLicenseFeature: no, hasPermission: yes, isMobile: false }));
        expect(unlicensed.result.current).toBeNull();
        const phone = renderHook(() => useToolboxWebpages({ can: yes, hasLicenseFeature: yes, hasPermission: yes, isMobile: true }));
        expect(phone.result.current).toBeNull();
        expect(listMock.enabled.every((on) => on === false)).toBe(true);
    });
});
