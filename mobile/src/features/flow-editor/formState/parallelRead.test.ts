import { canJoinFirstRead } from './index';

describe('First accepted response in the mobile editor', () => {
    const read = { type: 'http_request', method: 'GET' };

    it('requires at least two independent reads', () => {
        expect(canJoinFirstRead([[read]])).toBe(false);
        expect(canJoinFirstRead([[read], [read]])).toBe(true);
        expect(canJoinFirstRead([[read, read], [read]])).toBe(false);
    });

    it.each([
        { method: 'POST' }, { disabled: true }, { type: 'notification' },
        { httpPagination: { mode: 'page' } }, { forEach: { overRef: 'trigger.output.items' } },
    ])('refuses a branch that cannot be stopped independently under %j', override => {
        expect(canJoinFirstRead([[read], [{ ...read, ...override }]])).toBe(false);
    });
});
