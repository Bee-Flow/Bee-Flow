// The sections of the sidebar's Apps side (appsWorkspace.buildAppsSections) and who gets its Webpages part
// (useToolboxWebpages): someone with a page to open, or who may make webpages.
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildAppsSections, isAppsPage } from './appsWorkspace';
import type { NavRowItem, SidebarWebpage } from './sidebarNav';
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
const ALL = { apps: true, forms: true, webpages: true, meetings: true };
const idsOf = (rows: NavRowItem[]) => rows.map((row) => row.key);
const litOf = (rows: NavRowItem[]) => idsOf(rows.filter((row) => row.active));

describe('the sections of the Apps side', () => {
    it('are Applications, Forms, Webpages and Meetings, each only for someone who has it', () => {
        expect(buildAppsSections({ t, onNavigate: vi.fn(), ...ALL }).map((row) => row.label)).toEqual(['Applications', 'Forms', 'Webpages', 'Meetings']);
        expect(idsOf(buildAppsSections({ t, onNavigate: vi.fn(), ...ALL, apps: false, forms: false }))).toEqual(['toolbox-webpages', 'meetings']);
        expect(buildAppsSections({ t, onNavigate: vi.fn(), apps: false, forms: false, webpages: false, meetings: false })).toEqual([]);
    });

    it('open their page, and the one on screen is lit (a running app under Applications, a form under Forms)', () => {
        const onNavigate = vi.fn();
        const rows = buildAppsSections({ t, onNavigate, currentPage: 'appRun', ...ALL });
        expect(litOf(rows)).toEqual(['toolbox-apps']);
        rows[rows.length - 1].onClick?.();
        expect(onNavigate).toHaveBeenCalledWith('meetings');
        expect(litOf(buildAppsSections({ t, onNavigate, currentPage: 'formView', ...ALL }))).toEqual(['toolbox-forms']);
    });

    it.each(['toolbox', 'apps', 'appRun', 'forms', 'formView', 'webpages', 'meetings'])('makes %s a page of the Apps side', (page) => {
        expect(isAppsPage(page)).toBe(true);
    });

    it('leaves the chat, Documents and Studio on their own sides', () => {
        for (const page of ['agents', 'documents', 'studio', 'cowork', 'projects']) expect(isAppsPage(page), page).toBe(false);
    });
});

describe('the webpages behind the Apps side', () => {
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
