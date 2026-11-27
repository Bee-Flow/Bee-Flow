import { buildsAgents } from './permissions';

describe('who may build agents on the phone', () => {
    it('either agent right is enough, as on the web', () => {
        expect(buildsAgents({ create: true, manage: false })).toBe(true);
        expect(buildsAgents({ create: false, manage: true })).toBe(true);
        expect(buildsAgents({ create: false, manage: false })).toBe(false);
    });
});
