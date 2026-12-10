import { describe, expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';
import { adminPageTitle, pageTitle, usePageTitle } from './pageTitle';

const t = (_key: string, fallback?: string) => fallback ?? _key;

describe('pageTitle', () => {
    it('names each place, so the tabs and a screen reader tell the pages apart', () => {
        expect(pageTitle({ currentPage: 'projects' }, t)).toBe('Projects - Bee Flow');
        expect(pageTitle({ currentPage: 'projects', pathname: '/app/tasks/board' }, t)).toBe('Tasks - Bee Flow');
        expect(pageTitle({ currentPage: 'documents' }, t)).toBe('Documents - Bee Flow');
        expect(pageTitle({ currentPage: 'agents', showSettings: true }, t)).toBe('Settings - Bee Flow');
        expect(pageTitle({ currentPage: 'agents', showMarketplace: true }, t)).toBe('Agents - Bee Flow');
        expect(pageTitle({ currentPage: 'studio', studioSection: 'approvals' }, t)).toBe('Approvals - Bee Flow');
    });

    it('names each place behind More by its own name', () => {
        expect(pageTitle({ currentPage: 'toolbox' }, t)).toBe('More - Bee Flow');
        expect(pageTitle({ currentPage: 'apps' }, t)).toBe('Applications - Bee Flow');
        expect(pageTitle({ currentPage: 'forms' }, t)).toBe('Forms - Bee Flow');
        expect(pageTitle({ currentPage: 'webpages' }, t)).toBe('Webpages - Bee Flow');
        expect(pageTitle({ currentPage: 'settings', showSettings: true, pathname: '/app/settings/learning' }, t)).toBe('Learning Center - Bee Flow');
        // Its own address, and a course or a part of it, is the Learning Center too.
        expect(pageTitle({ currentPage: 'settings', showSettings: true, pathname: '/app/learn' }, t)).toBe('Learning Center - Bee Flow');
        expect(pageTitle({ currentPage: 'settings', showSettings: true, pathname: '/app/learn/course-foundations' }, t)).toBe('Learning Center - Bee Flow');
        expect(pageTitle({ currentPage: 'settings', showSettings: true, pathname: '/app/settings/memory' }, t)).toBe('Settings - Bee Flow');
        expect(pageTitle({ currentPage: 'notFound' }, t)).toBe('Page not found - Bee Flow');
    });

    it('uses the chat title in a chat and the project name in a project', () => {
        expect(pageTitle({ currentPage: 'agents', chatTitle: 'Offer for Jansen' }, t)).toBe('Offer for Jansen - Bee Flow');
        expect(pageTitle({ currentPage: 'agents', chatTitle: null }, t)).toBe('New chat - Bee Flow');
        expect(pageTitle({ currentPage: 'agents', chatTitle: null, agentName: 'Contract reviewer' }, t)).toBe('Contract reviewer - Bee Flow');
        expect(pageTitle({ currentPage: 'agents', chatTitle: 'Offer for Jansen', agentName: 'Contract reviewer' }, t)).toBe('Offer for Jansen - Bee Flow');
        expect(pageTitle({ currentPage: 'projects', projectName: 'Office move' }, t)).toBe('Office move - Bee Flow');
    });

    it('leaves the title to a running app, which names itself', () => {
        expect(pageTitle({ currentPage: 'appRun' }, t)).toBeNull();
    });

    it('leaves the admin pages to the dashboard, which names the page on screen', () => {
        expect(pageTitle({ currentPage: 'admin' }, t)).toBeNull();
        expect(adminPageTitle('People', t)).toBe('People - Admin dashboard - Bee Flow');
        expect(adminPageTitle(null, t)).toBe('Admin dashboard - Bee Flow');
    });

    it('falls back to the product name for a page it does not know', () => {
        expect(pageTitle({ currentPage: 'uiGallery' }, t)).toBe('Bee Flow');
    });

    it('writes the title into the document', () => {
        const { rerender } = renderHook(({ page }) => usePageTitle({ currentPage: page }, t), { initialProps: { page: 'projects' } });
        expect(document.title).toBe('Projects - Bee Flow');
        rerender({ page: 'cowork' });
        expect(document.title).toBe('Cowork - Bee Flow');
    });
});
