// @typecheck strict
/**
 * Step kind `send_view`: mail a report screen to named people of the organisation, each one the
 * numbers that person may see. Executor: actionExecutor/steps/send_view.mts (appStudio/reports/).
 *
 * The step is the delivery of a report: it runs in an action a schedule trigger starts (or a
 * threshold trigger, `content: "threshold"`), as the app owner, and sends from the owner's mailbox
 * connection like `send_email` does. What goes into a mail is read FOR THE RECIPIENT, as that person
 * would see the screen: their role, their row rules, their hidden measures. Never as the owner.
 * A recipient who is not a member of the app's organisation, who may not open the screen, or who
 * switched the reports of the app off gets nothing.
 */

'use strict';

module.exports = {
    kind: 'send_view',
    since: 5,
    side: 'server',
    fields: {
        connectorId: { type: 'string', required: true, maxLen: 80, description: 'The id of a `mailbox` connector of this app: the mailbox of the owner the mail is sent from (app_list_connectors lists them).' },
        recipients: { type: 'stringList', required: true, maxItems: 200, itemMaxLen: 254, description: 'E-mail addresses of members of the app\'s organisation, written out (no formula): the owner sees exactly who gets the report. Others are refused at send time. The installation caps how many are mailed in one run (STUDIO_REPORT_DELIVERY_MAX_RECIPIENTS).' },
        screenId: { type: 'string', maxLen: 80, description: 'The id of the screen whose numbers are mailed (content "screen").' },
        content: { type: 'enum', values: ['screen', 'threshold'], default: 'screen', description: '"screen": the totals of the measures the screen shows, per recipient. "threshold": only the name and the value of the measure a threshold trigger crossed, for the recipients who may see that measure.' },
        subject: { type: 'string', maxLen: 200, description: 'The subject. Left out: the name of the screen or of the measure.' },
        message: { type: 'string', maxLen: 1000, description: 'A sentence or two above the numbers. Plain text.' },
        resultVar: { type: 'string', maxLen: 60, description: 'The variable that gets { recipients, sent, refused, blocked, reasons }: counts, never addresses.' },
    },
    childSlots: [],
    // A mail that went out cannot be taken back: a failed step is not tried again on its own.
    retrySafe: false,
    budget: 'heavy',
    handler: 'file',
    // Never in a click, a background job, a mailbox hook, an AI run, a public page: only the unattended run of a trigger,
    // as the owner. In a saved test nothing is sent: it is recorded in `sent` with the number of recipients.
    policy: { click: 'refuse', background: 'refuse', mailboxHook: 'refuse', unattended: 'run', mcpRun: 'refuse', mcpDryRun: 'skip', public: 'refuse', test: 'capture', egress: 'outbound' },
    /** @param {Record<string, unknown>} s */
    summary: (s) => `send_view(${typeof s.screenId === 'string' && s.screenId ? s.screenId : s.content === 'threshold' ? 'threshold' : '?'})`,
    description: 'Mails a report screen to named members of the organisation. '
        + '`recipients` lists their e-mail addresses (written out, at most 200; the installation mails at most 50 per run by default), `connectorId` names the app\'s mailbox connection the mail is sent from, `screenId` the screen. '
        + 'Each recipient gets their own mail with the totals of the measures the screen shows, read as that person: their role and row rules decide the numbers, a measure they may not see is left out, and two people with different row rules get different mails. '
        + 'A recipient outside the organisation, a person who may not open the screen and a person who switched the reports off get nothing; the result counts them in `reasons`. No row of the report and no address is in a mail or in the result. '
        + 'Runs only in an action a trigger starts (a schedule), as the owner: not on a click, not in a background job, not on a public page. '
        + 'With `content: "threshold"` (an action started by a `measureThreshold` trigger) the mail only names the measure and its value, for the recipients who may see that measure. '
        + 'Needs the switch for report delivery to be on (STUDIO_REPORT_DELIVERY_ENABLED). '
        + 'Example: { "kind": "send_view", "connectorId": "conn_ab12cd", "screenId": "overview", "recipients": ["anna@example.org"], "subject": "Weekly numbers", "resultVar": "delivery" }.',
};
