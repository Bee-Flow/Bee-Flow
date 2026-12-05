import { coworkOfferHref, weekdayWords, WEEKDAYS } from './coworkOffer';

describe('the Cowork offer', () => {
    it('names the weekdays from Sunday', () => {
        expect(WEEKDAYS.map(([, en]) => en)).toEqual(['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']);
        expect(weekdayWords(1)[1]).toBe('Monday');
        expect(weekdayWords(9)[1]).toBe('Monday');
    });

    it('opens Cowork with the brief and the weekday', () => {
        expect(coworkOfferHref('  Send me the week & the totals ', 1)).toBe('/cowork?brief=Send%20me%20the%20week%20%26%20the%20totals&weekday=1');
    });

    it('cuts a very long brief', () => {
        const href = coworkOfferHref('x'.repeat(5000), 3);
        expect(decodeURIComponent(href.split('brief=')[1]?.split('&')[0] ?? '')).toHaveLength(4000);
    });
});
