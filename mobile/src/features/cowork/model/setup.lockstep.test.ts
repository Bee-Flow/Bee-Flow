/**
 * The set-up of a new task held to the web's: agent-hub components/cowork/coworkConfirmModel.ts (isAddress,
 * withRecipient, the delivery of `confirmView` and the `setup` of `startPayload`), run beside the port.
 */

import { loadWebModule } from '@/shared/testing/webModule';

import { isAddress, recipientsOf, setupFor, withRecipient, type Recipients } from './setup';

const web = loadWebModule<{
    isAddress: (v: string) => boolean;
    withRecipient: (to: Recipients, a: string) => Recipients;
    confirmView: (draft: unknown, choices: unknown, sentence: string, catalogue: unknown[]) => { recipients: Recipients; showFirst: boolean; sendsToOthers: boolean };
    startPayload: (view: unknown, steps: boolean) => { setup?: unknown };
}>('components/cowork/coworkConfirmModel.ts');

const ADDRESSES = ['ann@team.example', ' bo@team.example ', 'ANN@team.example', 'me', 'x@y', 'a@b..c', 'a b@c.d', '@c.d', 'a@b.c.', 'end@point.example.', 'two@@x.example'];
const payload = { title: 'Digest', prompt: 'Summarise', nextRunAt: '2026-12-07T08:00:00.000Z', repeatInterval: 'weekly', modelTier: 'auto', timezone: 'Europe/Amsterdam' };
const SENTENCE = 'Every Monday summarise the week and mail it to me and ann@team.example';

describe('the set-up of a new task', () => {
    it('reads addresses as the web does', () => {
        for (const a of ADDRESSES) expect([a, isAddress(a)]).toEqual([a, web.isAddress(a)]);
        const start: Recipients = { me: false, others: [] };
        expect(ADDRESSES.reduce(withRecipient, start)).toEqual(ADDRESSES.reduce(web.withRecipient, start));
    });

    it('sends to whom the sentence asked, and sets up what Start sends', () => {
        const deliveries = [
            { quote: 'mail it to me and ann@team.example', to: ['me', 'ann@team.example'] },
            { quote: 'mail it to me', to: ['me'] },
            { quote: 'send it to the board', to: ['bo@team.example'] },
            null,
        ];
        for (const delivery of deliveries) {
            const draft = { payload, spec: delivery ? { delivery } : {} };
            const view = web.confirmView(draft, {}, SENTENCE, []);
            const mine = recipientsOf(delivery, SENTENCE);
            expect(mine).toEqual(view.recipients);
            for (const steps of [true, false]) {
                for (const showFirst of [true, false]) {
                    const chosen = web.confirmView(draft, { showFirst }, SENTENCE, []);
                    expect(setupFor(mine, steps, showFirst)).toEqual(web.startPayload(chosen, steps).setup);
                }
            }
        }
    });
});
