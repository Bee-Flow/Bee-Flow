// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { cardFromTrigger, triggerFromChoice } from './startChoice';
import { cronFromPreset, describeCron, frequencyOf, presetFromCron, scheduleFor, withDayToggled } from '../flow/scheduleBuilderUtils';

describe('cardFromTrigger', () => {
    it('maps the stored trigger kinds onto the six start cards', () => {
        expect(cardFromTrigger(null)).toBe('manual');
        expect(cardFromTrigger({ kind: 'schedule' })).toBe('schedule');
        expect(cardFromTrigger({ kind: 'form' })).toBe('form');
        expect(cardFromTrigger({ kind: 'app_event', appEvent: { provider: 'nextcloud', event: 'file.new' } })).toBe('file');
        expect(cardFromTrigger({ kind: 'app_event', appEvent: { provider: 'gmail', event: 'mail.new' } })).toBe('email');
        expect(cardFromTrigger({ kind: 'app_event', appEvent: { provider: 'nextcloud', event: 'share.received' } })).toBe('app');
    });

    it('has no card for a webhook or agent start', () => {
        expect(cardFromTrigger({ kind: 'webhook' })).toBeNull();
        expect(cardFromTrigger({ kind: 'agent_call' })).toBeNull();
    });
});

describe('triggerFromChoice', () => {
    const base = { id: 't1', type: 'trigger', kind: 'manual', label: 'Manual' };
    const input = { cron: '0 7 * * 1,2,3,4,5', tz: 'Europe/Amsterdam', skipHolidays: true };

    it('writes a schedule with skipHolidays and renames a generated label', () => {
        const next = triggerFromChoice(base, { ...input, card: 'schedule' });
        expect(next).toMatchObject({ id: 't1', kind: 'schedule', label: 'Schedule', appEvent: null, form: null });
        expect(next.schedule).toEqual({ cron: '0 7 * * 1,2,3,4,5', tz: 'Europe/Amsterdam', skipHolidays: true });
    });

    it('keeps a label the user typed', () => {
        expect(triggerFromChoice({ ...base, label: 'Monday run' }, { ...input, card: 'schedule' }).label).toBe('Monday run');
    });

    it('maps new files to the only permitted source', () => {
        const next = triggerFromChoice(base, { ...input, card: 'file', providers: [{ id: 'google-drive', events: ['file.new'] }] });
        expect(next.kind).toBe('app_event');
        expect(cardFromTrigger(next)).toBe('file');
        expect(next.appEvent).toEqual({ provider: 'google-drive', event: 'file.new', filter: null });
        expect(next.schedule).toBeNull();
    });

    it('uses the only permitted mail provider for "e-mail received"', () => {
        const next = triggerFromChoice(base, { ...input, card: 'email', providers: [{ id: 'nextcloud', events: ['file.new'] }, { id: 'msgraph', events: ['mail.new'] }] });
        expect(next.appEvent).toMatchObject({ provider: 'msgraph', event: 'mail.new' });
    });

    it.each(['email', 'file', 'app'] as const)('never invents a source when the %s catalog is empty', card => {
        expect(() => triggerFromChoice(base, { ...input, card, providers: [] })).toThrow(/available/);
    });

    it('requires an explicit choice when more than one provider matches', () => {
        const providers = ['gmail', 'msgraph'].map(id => ({ id, events: ['mail.new'] }));
        const args = { ...input, card: 'email' as const, providers };
        expect(() => triggerFromChoice(base, args)).toThrow(/available/);
        const choice = { provider: 'msgraph', event: 'mail.new' };
        expect(triggerFromChoice(base, { ...args, choice }).appEvent).toEqual({ ...choice, filter: null });
        expect(() => triggerFromChoice(base, { ...args, choice: { ...choice, event: 'file.new' } })).toThrow();
        expect(() => triggerFromChoice(base, { ...args, choice, providers: providers.slice(0, 1) })).toThrow();
    });

    it('retains exactly the same event and filter until another event is chosen deliberately', () => {
        const appEvent = { provider: 'nextcloud', event: 'talk.message.new', filter: { room: 'Support' }, extra: 'retained' };
        const previous = { ...base, kind: 'app_event', appEvent };
        const providers = [{ id: 'nextcloud', events: ['deck.card.created', 'talk.message.new'] }];
        const args = { ...input, card: 'app' as const, providers };
        expect(triggerFromChoice(previous, args).appEvent).toEqual(appEvent);
        const other = { provider: 'nextcloud', event: 'deck.card.created' };
        expect(triggerFromChoice(previous, { ...args, choice: other }).appEvent).toEqual({ ...other, filter: null });
        const changed = [{ id: 'nextcloud', events: ['deck.card.created'] }];
        expect(() => triggerFromChoice(previous, { ...args, providers: changed })).toThrow(/available/);
    });

    it('gives a new form start the default declaration, and keeps an existing one', () => {
        const fresh = triggerFromChoice(base, { ...input, card: 'form', defaultForm: () => ({ title: 'F' }) });
        expect(fresh.form).toEqual({ title: 'F' });
        const kept = triggerFromChoice({ ...base, kind: 'form', form: { title: 'Mine' } }, { ...input, card: 'form', defaultForm: () => ({ title: 'F' }) });
        expect(kept.form).toEqual({ title: 'Mine' });
    });
});

describe('schedule in words', () => {
    it('reads a weekday schedule from a list or range and shows the same weekdays', () => {
        for (const cron of ['0 7 * * 1,2,3,4,5', '0 7 * * 1-5']) {
            const preset = presetFromCron(cron);
            expect(frequencyOf(cron, preset)).toBe('weekday');
            expect(cronFromPreset(preset)).toBe('0 7 * * 1,2,3,4,5');
        }
    });

    it('offers minute intervals without needing a custom schedule', () => {
        const preset = presetFromCron('*/15 * * * *');
        expect(preset.mode).toBe('minute');
        expect(cronFromPreset(preset)).toBe('*/15 * * * *');
    });

    it('lets day buttons steer the frequency', () => {
        const six = withDayToggled(presetFromCron('30 8 * * 1,2,3,4,5'), 6);
        expect(cronFromPreset(six)).toBe('30 8 * * 1,2,3,4,5,6');
        const seven = withDayToggled(six, 0);
        expect(seven.mode).toBe('daily');
        expect(cronFromPreset(seven)).toBe('30 8 * * *');
    });

    it('switches to monthly on the chosen day', () => {
        const preset = scheduleFor('monthly', { ...presetFromCron('0 9 * * *'), day: 15 });
        expect(cronFromPreset(preset)).toBe('0 9 15 * *');
    });
});

describe('describeCron', () => {
    it('says "every weekday" with the time zone', () => {
        expect(describeCron('0 7 * * 1,2,3,4,5', { tz: 'Europe/Amsterdam' })).toBe('Every weekday at 07:00 · Europe/Amsterdam');
    });

    it('keeps the plain English sentence for existing callers', () => {
        expect(describeCron('30 8 * * 1,3')).toBe('Weekly on Mon, Wed at 08:30');
        expect(describeCron('0 9 * * *')).toBe('Every day at 09:00');
    });

    it('translates through t with the sentence parameters', () => {
        const t = (key: string, fallback: string, params?: Record<string, unknown>) => `${key}|${fallback}|${JSON.stringify(params || {})}`;
        expect(describeCron('0 7 * * *', { t })).toBe('automations.schedule.every_day_at|Every day at {time}|{"time":"07:00"}');
    });
});
