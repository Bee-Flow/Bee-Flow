import { describe, expect, it } from 'vitest';
import type { AppDefinition } from '../inspector/appDefinition';
import { addThresholdMail, cronToPlan, parseRecipients, planToCron, removeScreenDelivery, screenDelivery, setScreenDelivery } from './reportDeliveryOps';
import { definitionTriggers } from './serverTriggerOps';

const DEF = { schemaVersion: 5, screens: [{ id: 'scr_sales', name: 'Sales', sections: [] }], actions: {} } as unknown as AppDefinition;
const MAIL = { recipients: ['owner@example.org'], connectorId: 'conn_mail' };
const AMS = { cron: '0 8 * * 1', tz: 'Europe/Amsterdam' };

describe('reportDeliveryOps', () => {
    it('says how often in words and back: every day, every week on a day, every month on a day, at a time', () => {
        expect(planToCron({ every: 'day', weekday: 1, monthDay: 1, time: '07:30' })).toBe('30 7 * * *');
        expect(planToCron({ every: 'week', weekday: 1, monthDay: 1, time: '08:00' })).toBe('0 8 * * 1');
        expect(planToCron({ every: 'month', weekday: 1, monthDay: 31, time: '09:05' })).toBe('5 9 28 * *');
        expect(cronToPlan('30 7 * * *')).toMatchObject({ every: 'day', time: '07:30' });
        expect(cronToPlan('0 8 * * 1')).toMatchObject({ every: 'week', weekday: 1, time: '08:00' });
        expect(cronToPlan('5 9 15 * *')).toMatchObject({ every: 'month', monthDay: 15, time: '09:05' });
        expect(cronToPlan('0 8 * * 1-5')).toBeNull();
    });

    it('mails a screen with a send_view step in a new action and a schedule trigger; a second save changes the same pair', () => {
        const once = setScreenDelivery(DEF, 'scr_sales', MAIL, AMS);
        const [actionId, action] = Object.entries(once.actions ?? {})[0];
        expect(action).toEqual({ kind: 'sequence', steps: [{ kind: 'send_view', connectorId: 'conn_mail', screenId: 'scr_sales', recipients: ['owner@example.org'], resultVar: 'delivery' }] });
        expect(definitionTriggers(once)).toEqual([{ id: 'trigger1', kind: 'schedule', actionId, schedule: AMS }]);
        expect(screenDelivery(once, 'scr_sales')).toMatchObject({ actionId, triggerId: 'trigger1', mail: MAIL, cron: '0 8 * * 1' });

        const twice = setScreenDelivery(once, 'scr_sales', { ...MAIL, recipients: ['a@example.org', 'b@example.org'] }, { cron: '0 7 * * *', tz: 'Europe/Amsterdam' });
        expect(Object.keys(twice.actions ?? {})).toEqual([actionId]);
        expect(definitionTriggers(twice)).toHaveLength(1);
        expect(screenDelivery(twice, 'scr_sales')).toMatchObject({ mail: { recipients: ['a@example.org', 'b@example.org'] }, cron: '0 7 * * *' });

        const stopped = removeScreenDelivery(twice, 'scr_sales');
        expect(stopped.actions).toEqual({});
        expect('triggers' in stopped).toBe(false);
    });

    it('a warning on a measure is a threshold trigger with the limit given, and an action that mails only the measure and its value', () => {
        const next = addThresholdMail(DEF, { measure: 'revenue', op: 'lt', value: 20000 }, MAIL);
        const [actionId, action] = Object.entries(next.actions ?? {})[0];
        expect(action).toEqual({ kind: 'sequence', steps: [{ kind: 'send_view', content: 'threshold', connectorId: 'conn_mail', recipients: ['owner@example.org'], resultVar: 'delivery' }] });
        expect(definitionTriggers(next)).toEqual([{ id: 'trigger1', kind: 'measureThreshold', actionId, measure: 'revenue', op: 'lt', value: 20000, schedule: { everyMinutes: 60 } }]);
    });

    it('reads addresses from what was typed', () => {
        expect(parseRecipients('a@example.org, b@example.org;c@example.org\nnot-an-address a@example.org')).toEqual(['a@example.org', 'b@example.org', 'c@example.org']);
    });
});
