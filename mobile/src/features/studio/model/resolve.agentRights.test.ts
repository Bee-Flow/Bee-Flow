/**
 * Agents in Studio open for either agent right: create_agents (build your own)
 * or manage_agents (every agent of the organisation), as on the web.
 */

import { buildAccessSnapshot, type AccessSnapshot } from '@/core/access';
import { compileEntitlements } from '@/core/access/model/entitlements';

import { canSeeStudio, resolveSections } from './resolve';

function who(permissions: string[]): AccessSnapshot {
    return buildAccessSnapshot({
        user: { id: 'u1', displayName: 'Ada', isAdmin: false, role: 'user', provider: 'local' },
        permissions: { permissions, groups: [], organizations: [], allowedAgentTypes: [], canUseFeature: {} },
        entitlements: {
            state: 'ready',
            data: compileEntitlements({
                mode: 'cloud', tier: 'enterprise', superAdmin: false, degraded: false,
                ceiling: { core: [], beta: [], integration: [] }, effective: { core: [], beta: [], integration: [] },
                reasons: {}, registry: [],
            }),
        },
    });
}

describe('the agents section and the agent rights', () => {
    it('opens for create_agents alone, and gives Studio to its holder', () => {
        const sections = resolveSections(who(['create_agents']));
        expect(sections.map((s) => s.id)).toContain('agents');
        expect(canSeeStudio(who(['create_agents']), sections)).toBe(true);
    });

    it('opens for manage_agents alone', () => {
        expect(resolveSections(who(['manage_agents'])).map((s) => s.id)).toContain('agents');
    });

    it('stays closed without either', () => {
        expect(resolveSections(who(['use_apps'])).map((s) => s.id)).not.toContain('agents');
    });
});
