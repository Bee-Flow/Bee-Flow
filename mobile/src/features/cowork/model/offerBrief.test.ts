import { offerBrief } from './offerBrief';

const t = (key: string, fallback: string, vars: Record<string, string | number> = {}) =>
    Object.entries(vars).reduce((text, [k, v]) => text.split(`{${k}}`).join(String(v)), fallback);

describe('the brief a chat offer hands to Cowork', () => {
    it('says the weekday in front of the message', () => {
        expect(offerBrief('Send me the weekly totals', '1', t)).toBe('Every Monday: Send me the weekly totals');
        expect(offerBrief('Send me the weekly totals', '0', t)).toBe('Every Sunday: Send me the weekly totals');
    });

    it('hands over the message alone when the weekday is missing or not a day', () => {
        expect(offerBrief('Send me the totals', undefined, t)).toBe('Send me the totals');
        expect(offerBrief('Send me the totals', '', t)).toBe('Send me the totals');
        expect(offerBrief('Send me the totals', '9', t)).toBe('Send me the totals');
        expect(offerBrief('Send me the totals', 'soon', t)).toBe('Send me the totals');
    });

    it('starts empty without a message', () => {
        expect(offerBrief(undefined, '2', t)).toBe('');
        expect(offerBrief('   ', '2', t)).toBe('');
    });
});
