import { startConfirmed } from './start';

const proposal = {
    title: 'Digest', prompt: 'Summarise the week', nextRunAt: '2027-01-11T09:00:00Z',
    repeatInterval: 'weekly', modelTier: 'auto', timezone: 'UTC',
    setup: { steps: true, sendsTo: [] },
};
const saved = { id: 'digest', setup: { steps: 'wanted' } };

describe('confirming an assignment on the phone', () => {
    it('saves before requesting exactly one test for the saved assignment', async () => {
        const save = jest.fn(async () => saved);
        const make = jest.fn();
        await expect(startConfirmed(proposal, save, make)).resolves.toBe('testing');
        expect(save).toHaveBeenCalledWith(proposal);
        expect(make).toHaveBeenCalledTimes(1);
        expect(make).toHaveBeenCalledWith(saved.id);
    });

    it('keeps the existing assignment when starting its test fails', async () => {
        const save = jest.fn(async () => saved);
        await expect(startConfirmed(proposal, save, async () => { throw new Error('offline'); })).resolves.toBe('held');
        expect(save).toHaveBeenCalledTimes(1);
    });

    it('never requests steps for a live assignment or an unrecognised response', async () => {
        const make = jest.fn();
        const live = { ...proposal, setup: { steps: false, sendsTo: [] } };
        await expect(startConfirmed(live, async () => ({ ...saved, setup: null }), make)).resolves.toBe('scheduled');
        await expect(startConfirmed(proposal, async () => null, make)).resolves.toBe('unknown');
        await expect(startConfirmed(proposal, async () => ({ ...saved, setup: null }), make)).resolves.toBe('unknown');
        expect(make).not.toHaveBeenCalled();
    });

    it('keeps the confirmation open after a rejected save', async () => {
        const make = jest.fn();
        await expect(startConfirmed(proposal, async () => { throw new Error('unavailable'); }, make)).rejects.toThrow('unavailable');
        expect(make).not.toHaveBeenCalled();
    });
});
