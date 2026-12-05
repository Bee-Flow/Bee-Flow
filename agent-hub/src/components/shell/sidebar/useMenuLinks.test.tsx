import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { tParams } from '@/test/i18n';
import { useMenuLinks } from './useMenuLinks';

const SECTIONS = [
    { id: 'agents', urlSegment: 'agents', labelFallback: 'Agents' },
    { id: 'apps', urlSegment: 'apps', labelFallback: 'Applications', locked: 'licence' },
    { id: 'meeting-notes', urlSegment: 'meetings', labelFallback: 'Meeting notes', locked: null },
];
const BUILDER = { permissions: ['create_agents'] };
const MEMBER = { permissions: [] };

const linksOf = (over: Partial<Parameters<typeof useMenuLinks>[0]> = {}) => renderHook(() => useMenuLinks({
    t: tParams, locale: 'en', user: BUILDER, studioSections: SECTIONS, canSeeStudio: true, canOpenAdmin: true, ...over,
})).result.current;

describe('what of Studio and the admin dashboard a person can keep in their menu', () => {
    it('is Start and every section of Studio that opens for a builder', () => {
        expect(linksOf().links.studio.map(({ id, label, page }) => ({ id, label, page }))).toEqual([
            { id: 'start', label: 'Start', page: 'studio/start' },
            { id: 'agents', label: 'Agents', page: 'studio/agents' },
            { id: 'meeting-notes', label: 'Meeting notes', page: 'studio/meetings' },
        ]);
    });

    it('leaves out Start for someone who builds nothing, and a section that is locked for everyone', () => {
        expect(linksOf({ user: MEMBER }).links.studio.map((link) => link.id)).toEqual(['agents', 'meeting-notes']);
    });

    it('is nothing of Studio for someone Studio does not open for', () => {
        expect(linksOf({ canSeeStudio: false }).links.studio).toEqual([]);
    });

    it('is no admin page for someone without the dashboard, and nothing is read for them', () => {
        const { links, adminSource } = linksOf({ canOpenAdmin: false });
        expect(links.admin).toEqual([]);
        expect(adminSource(true)).toBeNull();
    });

    it('does not know the admin pages until they are read, and reads them only when they are wanted', () => {
        const { links, adminSource } = linksOf();
        expect(links.admin).toBeNull();
        expect(adminSource(false)).toBeNull();
        expect(adminSource(true)).not.toBeNull();
    });
});
