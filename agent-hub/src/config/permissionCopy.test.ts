import { describe, expect, it } from 'vitest';
import { PERMISSION_CATALOG, permissionsForRole } from './orgRoles';
import { translatePermission } from './permissionCopy';
import type { TranslateFn } from '@/hooks/useTranslation';

/** A translator that answers from a small dictionary and otherwise with the fallback. */
const dutch = ((key: string, fallback?: unknown) => ({
    'permissions.create_agents': 'Agents maken',
    'permissions.manage_agents': 'Alle agents beheren',
} as Record<string, string>)[key] ?? fallback) as unknown as TranslateFn;

describe('the agent rights on the Roles screen', () => {
    it('names both rights plainly, create before manage', () => {
        expect(PERMISSION_CATALOG.create_agents.label).toBe('Create agents');
        expect(PERMISSION_CATALOG.manage_agents.label).toBe('Manage all agents');
        const ids = permissionsForRole('agent_editor', [{ id: 'agent_editor', permissions: ['manage_agents', 'create_agents'] }]).map((p) => p.id);
        expect(ids).toEqual(['create_agents', 'manage_agents']);
    });

    it('translates every catalogued permission, label and description', () => {
        const p = translatePermission(dutch, { id: 'create_agents', ...PERMISSION_CATALOG.create_agents });
        expect(p).toEqual({ id: 'create_agents', label: 'Agents maken', desc: PERMISSION_CATALOG.create_agents.desc });
        for (const id of Object.keys(PERMISSION_CATALOG)) {
            const seen: string[] = [];
            const spy = ((key: string, fallback?: unknown) => { seen.push(key); return fallback; }) as unknown as TranslateFn;
            translatePermission(spy, { id, ...PERMISSION_CATALOG[id] });
            expect(seen, id).toEqual([`permissions.${id}`, `permissions.${id}_desc`]);
        }
    });

    it('keeps a permission it has no words for as it came', () => {
        const unknown = { id: 'use_future_thing', label: 'Use Future Thing', desc: '' };
        expect(translatePermission(dutch, unknown)).toEqual(unknown);
    });
});
