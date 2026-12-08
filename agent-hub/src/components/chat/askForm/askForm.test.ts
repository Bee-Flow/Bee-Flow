/**
 * The ask_user card's model (./askForm.ts): what the card starts with, when it may be sent, what the AI reads and
 * what the chat shows, and where a card stands in the conversation.
 */
import { describe, expect, it } from 'vitest';
import {
    buildReply, formStateOf, hasSendButton, initialValues, parseNumber, pickSends, problemsOf, readAskForm, type AskForm,
} from './askForm';

const t = (_key: string, fallback: string, params?: Record<string, unknown>) =>
    fallback.replace(/\{(\w+)\}/g, (_m, k: string) => String(params?.[k] ?? ''));

const TRIP: AskForm = {
    id: 'f_1',
    title: 'Your trip',
    fields: [
        { id: 'where', type: 'choice', label: 'Where to?', options: ['Rome', 'Paris'], default: 'Paris' },
        { id: 'when', type: 'date', label: 'Leaving on' },
        { id: 'people', type: 'number', label: 'How many people?', min: 1, max: 9, unit: 'people', default: 2 },
        { id: 'pet', type: 'yes_no', label: 'Bringing a pet?', yesLabel: 'Yes, the dog comes', noLabel: 'No pets' },
        { id: 'extras', type: 'multi_choice', label: 'Extras', options: ['Breakfast', 'Parking'], required: false },
        { id: 'note', type: 'long_text', label: 'Anything else?', required: false },
    ],
};

describe('the ask_user card model', () => {
    it('starts with the AI\'s own guesses and nothing else', () => {
        expect(initialValues(TRIP)).toEqual({ where: 'Paris', when: '', people: '2', pet: null, extras: [], note: '' });
    });

    it('cannot be sent while a required field is open or a value does not fit', () => {
        const values = initialValues(TRIP);
        expect(problemsOf(TRIP, values)).toEqual({ when: 'required', pet: 'required' });
        expect(problemsOf(TRIP, { ...values, when: '2026-12-20', pet: false, people: '12' })).toEqual({ people: 'too_high' });
        expect(problemsOf(TRIP, { ...values, when: '2026-12-20', pet: false, people: 'a few' })).toEqual({ people: 'not_a_number' });
        expect(problemsOf(TRIP, { ...values, when: '2026-12-20', pet: true })).toEqual({});
    });

    it('reads numbers as people type them', () => {
        expect(parseNumber('1,5')).toBe(1.5);
        expect(parseNumber('1.5')).toBe(1.5);
        expect(parseNumber('1.250,50')).toBe(1250.5);
        expect(parseNumber('1,250.50')).toBe(1250.5);
        expect(parseNumber('1.000.000')).toBe(1000000);
        expect(parseNumber('2 500')).toBe(2500);
        expect(parseNumber('twee')).toBeNull();
        expect(parseNumber('')).toBeNull();
    });

    it('sends the AI a plain list and keeps the person\'s words for the chat', () => {
        const values = { ...initialValues(TRIP), when: '2026-12-20', pet: false, extras: ['Parking'] };
        const reply = buildReply(TRIP, values, 'en', t);
        // The weekday's comma depends on the ICU data of the runtime.
        const day = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(2026, 11, 20));
        expect(day).toMatch(/^Sunday,? 20 December 2026$/);
        expect(reply.text).toBe([
            'My answers to "Your trip":',
            '- Where to?: Paris',
            `- Leaving on: ${day} (2026-12-20)`,
            '- How many people?: 2 people',
            '- Bringing a pet?: No pets',
            '- Extras: Parking',
            '- Anything else?: (not answered)',
        ].join('\n'));
        expect(reply.formAnswers.formId).toBe('f_1');
        expect(reply.formAnswers.answers.map(a => a.display)).toEqual(['Paris', day, '2 people', 'No pets', 'Parking', '']);
        expect(reply.formAnswers.answers[5].skipped).toBe(true);
    });

    it('writes dates and numbers in the reading language', () => {
        const reply = buildReply(TRIP, { ...initialValues(TRIP), when: '2026-12-20', pet: true, people: '1,5' }, 'nl', t);
        expect(reply.formAnswers.answers[1].display).toBe('zondag 20 december 2026');
        expect(reply.formAnswers.answers[2].display).toBe('1,5 people');
    });

    it('one choice is a quick reply: the answer alone is the message', () => {
        const quick: AskForm = { id: 'f_2', fields: [{ id: 'ok', type: 'yes_no', label: 'Shall I send it?', yesLabel: 'Yes, send it', noLabel: 'No, keep the draft' }] };
        expect(pickSends(quick)).toBe(true);
        expect(hasSendButton(quick)).toBe(false);
        expect(pickSends(TRIP)).toBe(false);
        expect(buildReply(quick, { ok: true }, 'en', t).text).toBe('Yes, send it');
    });

    it('one optional question left empty still says something: the AI reads that it was not answered', () => {
        const extra: AskForm = { id: 'f_6', fields: [{ id: 'more', type: 'text', label: 'Anything to add?', required: false }] };
        expect(hasSendButton(extra)).toBe(true);
        expect(problemsOf(extra, { more: '' })).toEqual({});
        const reply = buildReply(extra, { more: '' }, 'en', t);
        expect(reply.text).toBe('Anything to add?: (not answered)');
        expect(reply.formAnswers.answers).toEqual([{ id: 'more', label: 'Anything to add?', type: 'text', display: '', skipped: true }]);
    });

    it('one question with suggestions sends at a click, and keeps a Send button for an answer typed by hand', () => {
        const until: AskForm = { id: 'f_3', fields: [{ id: 'until', type: 'time', label: 'Until when?', options: ['21:00', '22:00'] }] };
        expect(pickSends(until)).toBe(true);
        expect(hasSendButton(until)).toBe(true);
        expect(buildReply(until, { until: '22:30' }, 'en', t).text).toBe('22:30');
        expect(problemsOf(until, { until: '25:00' })).toEqual({ until: 'not_a_time' });
        const people: AskForm = { id: 'f_4', fields: [{ id: 'n', type: 'number', label: 'How many?', unit: 'people', options: ['4', '6'] }] };
        expect(buildReply(people, { n: '7' }, 'en', t).text).toBe('7 people');
        const room: AskForm = { id: 'f_5', fields: [{ id: 'r', type: 'choice', label: 'Which room?', options: ['Small'], allowOther: true, default: 'The attic' }] };
        expect(hasSendButton(room)).toBe(true);
        expect(initialValues(room)).toEqual({ r: 'The attic' });
    });

    it('knows whether its card was answered, passed by or is still open', () => {
        const answer = { id: 'a1', role: 'assistant', askForm: TRIP };
        const filled = { id: 'u2', role: 'user', formAnswers: { formId: 'f_1', answers: [{ id: 'where', label: 'Where to?', type: 'choice', display: 'Paris' }] } };
        expect(formStateOf(answer, [answer])).toEqual({ kind: 'pending' });
        expect(formStateOf(answer, [answer, filled])).toMatchObject({ kind: 'answered' });
        expect(formStateOf(answer, [answer, { id: 'u3', role: 'user', content: 'Just Rome, next week' }])).toEqual({ kind: 'skipped' });
    });

    it('reads only forms it can draw', () => {
        expect(readAskForm({ id: 'x', fields: [{ id: 'a', type: 'colour', label: 'A' }] })).toBeNull();
        expect(readAskForm(null)).toBeNull();
        expect(readAskForm(TRIP)?.fields).toHaveLength(6);
    });
});
