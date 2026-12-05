import { completedToolCount, errorCardKind } from './errorCard';

describe('which error card a failure gets', () => {
    it('calls a plain failure a service fault', () => {
        expect(errorCardKind('mistral API error 401', 0)).toBe('service');
    });

    it('calls a limit or a subscription state an account problem', () => {
        expect(errorCardKind('You reached the monthly message limit', 0)).toBe('account');
        expect(errorCardKind('Your subscription was cancelled', 0)).toBe('account');
    });

    it('says how far a turn got once any of its actions ran, whatever the text', () => {
        expect(errorCardKind('mistral API error 401', 2)).toBe('afterActions');
        expect(errorCardKind('monthly message limit', 1)).toBe('afterActions');
    });
});

describe('the actions that finished', () => {
    it('counts the calls that were done and did not fail', () => {
        expect(
            completedToolCount([
                { id: '1', name: 'a', status: 'done' },
                { id: '2', name: 'b', status: 'done', failed: true },
                { id: '3', name: 'c', status: 'running' },
                { id: '4', name: 'd', status: 'error' },
            ]),
        ).toBe(1);
        expect(completedToolCount(undefined)).toBe(0);
    });
});
