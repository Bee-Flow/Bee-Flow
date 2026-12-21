/** Only a literal code is public. A template or a binding must never look like a supported reply. */
import type { FormDraft } from '@/features/flow-editor/formState';

import { msg, type EditorSpec } from '../spec';

const STATUSES = [200, 201, 202, 204, 400, 409, 422];
const CODE_HELP = msg(
    'automation_webhooks.codeHelp',
    'Use 1–64 letters, numbers, dots, dashes or underscores. The sender sees this exact code. Leave out personal data and secrets.',
);

const noContent = (draft: FormDraft) => Number(draft.replyStatus) === 204;
const validCode = (draft: FormDraft) => typeof draft.replyCode === 'string' && /^[a-zA-Z0-9._-]{1,64}$/.test(draft.replyCode);

export const WEBHOOK_RESPONSE: EditorSpec = {
    type: 'webhook_response',
    sections: [
        {
            key: 'config',
            defaultOpen: true,
            title: msg('automation_webhooks.response', 'Response to the caller'),
            intro: msg(
                'automation_webhooks.node.help',
                'The first response reached within two seconds answers the caller. Otherwise the webhook returns its usual HTTP 202. The run continues.',
            ),
            fields: [
                {
                    kind: 'select',
                    key: 'replyStatus',
                    label: msg('automation_webhooks.status', 'HTTP status'),
                    options: STATUSES.map((status) => ({ value: String(status), label: String(status) })),
                    write: (status) => ({ replyStatus: Number(status) }),
                },
                {
                    kind: 'text',
                    key: 'replyCode',
                    label: msg('automation_webhooks.code', 'Public code'),
                    hint: CODE_HELP,
                    error: (draft) => validCode(draft) ? null : CODE_HELP,
                    required: true,
                    maxLength: 64,
                    visibleWhen: (draft) => !noContent(draft),
                },
                {
                    kind: 'note',
                    id: 'empty',
                    hint: msg('automation_webhooks.noContent', 'This status sends an empty response.'),
                    visibleWhen: noContent,
                },
                {
                    kind: 'display',
                    id: 'preview',
                    multiline: true,
                    label: msg('automation_webhooks.preview', 'Response preview'),
                    visibleWhen: (draft) => STATUSES.includes(Number(draft.replyStatus)) && (noContent(draft) || validCode(draft)),
                    show: (draft) => noContent(draft) ? '204' : String(draft.replyStatus) + ' ' + JSON.stringify({ code: draft.replyCode }),
                },
                {
                    kind: 'note',
                    id: 'retryWarning',
                    tone: 'warning',
                    visibleWhen: (draft) => Number(draft.replyStatus) >= 400,
                    hint: msg('automation_webhooks.retry', 'Some senders retry requests after a 4xx response. The run still continues.'),
                },
                { kind: 'note', id: 'dry', hint: msg('automation_webhooks.dry', 'Test runs only preview the response.') },
            ],
        },
    ],
};
