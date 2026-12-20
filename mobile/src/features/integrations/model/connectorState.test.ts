import { CONNECTORS } from './catalog';
import { connectorState, connectorVisible } from './connectorState';

const byProvider = (provider: string) => {
    const connector = CONNECTORS.find((c) => c.provider === provider);
    if (!connector) throw new Error(`no connector ${provider}`);
    return connector;
};

describe('connectorState', () => {
    it('reads nothing into a missing status', () => {
        expect(connectorState(byProvider('google'), null)).toEqual({
            identity: null,
            notConfigured: false,
            needsReauth: false,
            connected: false,
        });
    });

    it('names the account from the field that provider uses', () => {
        const google = connectorState(byProvider('google'), { connected: true, email: 'a@b.nl' });
        expect(google.identity).toBe('a@b.nl');
        expect(google.connected).toBe(true);
    });

    it('only calls a provider unconfigured when it reports that it can be', () => {
        expect(connectorState(byProvider('google'), { connected: false, configured: false }).notConfigured).toBe(
            true,
        );
        expect(connectorState(byProvider('github'), { connected: false, configured: false }).notConfigured).toBe(
            false,
        );
    });

    describe('connectorVisible: only what a member can use', () => {
        const visible = (provider: string, status: Parameters<typeof connectorVisible>[1], orgAllowed: string[] | null | undefined) =>
            connectorVisible(byProvider(provider), status, orgAllowed);

        it('shows everything until the organisation list is known, and when it has no list', () => {
            expect(visible('google', null, undefined)).toBe(true);
            expect(visible('google', null, null)).toBe(true);
        });

        it('hides an account whose apps the organisation did not switch on', () => {
            expect(visible('google', { connected: false }, ['outlook', 'github'])).toBe(false);
            expect(visible('microsoft', { connected: false }, ['outlook'])).toBe(true);
            expect(visible('microsoft', { connected: false }, ['sharepoint'])).toBe(true);
            expect(visible('google', { connected: false }, ['gmail'])).toBe(true);
            expect(visible('github', { connected: false }, ['gmail'])).toBe(false);
            expect(visible('linkedin', { connected: false }, ['linkedin'])).toBe(true);
            expect(visible('withings', { connected: false }, [])).toBe(false);
        });

        it('hides a provider no administrator has set up, rather than saying to ask one', () => {
            expect(visible('google', { connected: false, configured: false }, undefined)).toBe(false);
        });

        it('keeps an account the person already linked, so it can be disconnected', () => {
            expect(visible('google', { connected: true }, ['outlook'])).toBe(true);
            expect(visible('google', { connected: true, needsReauth: true, configured: false }, [])).toBe(true);
        });
    });
});
