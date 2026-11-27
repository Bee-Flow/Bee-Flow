import { describe, expect, it } from 'vitest';
import { buildsAgents } from './agentRights';

const holding = (...held: string[]) => (perm: string) => held.includes(perm);

describe('who may open the agent builder', () => {
    it('either agent right is enough', () => {
        expect(buildsAgents(holding('create_agents'))).toBe(true);
        expect(buildsAgents(holding('manage_agents'))).toBe(true);
    });

    it('nobody else', () => {
        expect(buildsAgents(holding('use_apps', 'admin_agents'))).toBe(false);
        expect(buildsAgents(holding())).toBe(false);
    });
});
