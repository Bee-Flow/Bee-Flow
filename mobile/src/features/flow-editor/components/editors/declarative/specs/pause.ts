/**
 * Wait and Notification — the web's WaitFields (collectionEditors/WaitFields.tsx) and
 * NotificationFields (actionEditors/notificationFields.jsx).
 */

import { allowsSavedWait } from '@/features/flow-editor/components/editors/shared/allowsSavedWait';
import { channelLabel, channelOptionsFor, normalizeChannels, stepChannelsToUi } from '@/features/flow-editor/formState/notificationDefaults';

import { msg, type EditorSpec } from '../spec';
import { FOR_EACH, repeatsOrRetries, RETRY, TITLES } from './common';

export const WAIT: EditorSpec = {
    type: 'wait',
    sections: [
        {
            key: 'config',
            title: TITLES.configuration,
            defaultOpen: true,
            fields: [
                {
                    kind: 'select',
                    key: 'waitMode',
                    label: msg('automation_waits.mode', 'Resume after'),
                    hint: (_, ctx) => allowsSavedWait(ctx) && !ctx.step.forEach ? null : msg('automation_waits.mainOnly', 'Use a duration here. Add a wait to the main flow to resume on a date or an external callback.'),
                    options: (_, ctx) => {
                        const disabled = !allowsSavedWait(ctx) || !!ctx.step.forEach;
                        return [
                            { value: 'duration', label: msg('automation_waits.duration', 'Duration') },
                            { value: 'until', label: msg('automation_waits.until', 'Date and time'), disabled },
                            { value: 'callback', label: msg('automation_waits.callback', 'External callback'), disabled },
                        ];
                    },
                },
                {
                    kind: 'text',
                    key: 'until',
                    visibleWhen: draft => draft.waitMode === 'until',
                    required: true,
                    label: msg('automation_waits.until', 'Date and time'),
                    hint: msg('mobile.flow.wait.offset', 'Include the time zone, for example 2030-01-15T09:00:00+01:00. Past dates resume immediately.'),
                    example: '2030-01-15T09:00:00+01:00',
                },
                {
                    kind: 'duration',
                    key: 'callbackTimeoutSeconds',
                    callback: true,
                    visibleWhen: draft => draft.waitMode === 'callback',
                    required: true,
                    label: msg('automation_waits.timeout', 'Callback timeout'),
                    hint: msg('mobile.flow.wait.callback_hint', 'From one minute to 30 days. Manage callback credentials in Studio.'),
                },
                {
                    kind: 'duration',
                    key: 'seconds',
                    visibleWhen: draft => draft.waitMode === 'duration',
                    required: true,
                    label: msg('mobile.flow.wait.for', 'Wait for'),
                    hint: msg('mobile.flow.wait.hint', 'Up to 24 hours. Dry-run skips the wait.'),
                },
            ],
        },
    ],
};

/** A notification STEP delivers to the bell and email only (validate.js NOTIFICATION_STEP_CHANNELS). */
const channelOptions = () =>
    channelOptionsFor('step').map((o) => ({ value: o.key, label: channelLabel(o), fixed: o.always }));

export const NOTIFICATION: EditorSpec = {
    type: 'notification',
    sections: [
        {
            key: 'message',
            title: msg('mobile.flow.notification.message', 'Message'),
            defaultOpen: true,
            fields: [
                { kind: 'template', key: 'title', label: msg('mobile.flow.notification.title', 'Title'), example: 'New invoice received' },
                {
                    kind: 'template',
                    key: 'body',
                    multiline: true,
                    required: true,
                    label: msg('mobile.flow.notification.body', 'Body'),
                    hint: msg('mobile.flow.notification.body_hint', 'Tap Insert data to add a value from an earlier step.'),
                    example: 'From: {{trigger.output.from}}\nSubject: {{trigger.output.subject}}',
                },
                {
                    kind: 'chips',
                    id: 'channels',
                    label: msg('mobile.flow.notification.send_to', 'Send to'),
                    hint: msg(
                        'mobile.flow.notification.send_to_hint',
                        'In-app lands in the Bee Flow notification centre — the bell in the top bar. Email goes to the person this automation belongs to.',
                    ),
                    options: channelOptions,
                    read: (draft) => stepChannelsToUi(draft.channels),
                    write: (value) => ({ channels: normalizeChannels(value) }),
                },
            ],
        },
        {
            key: 'advanced',
            title: TITLES.advanced,
            defaultOpen: repeatsOrRetries,
            hasContent: repeatsOrRetries,
            fields: [FOR_EACH, RETRY],
        },
    ],
};
