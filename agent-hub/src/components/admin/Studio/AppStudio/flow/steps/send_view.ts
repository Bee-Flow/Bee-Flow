import { MailCheck } from 'lucide-react';
import type { StepKindModule } from '../stepKinds';

/**
 * The editor's entry for the `send_view` step (server/appStudio/componentSpecs/steps/send_view.js): a
 * report screen mailed to named members of the organisation, each one the numbers that person may see,
 * from the owner's mailbox connection. It runs in an action a schedule (or a threshold) starts. Its
 * fields are drawn from the spec by StepSettings.
 */
const NS = 'studio_reports.step';

const entry: StepKindModule = {
    kind: 'send_view',
    meta: {
        label: 'Mail a report', labelKey: `${NS}.label`, group: 'Data', icon: MailCheck,
        blurb: 'Mail a screen to named people of the organisation, each with the numbers they may see.',
        blurbKey: `${NS}.blurb`,
        server: true,
    },
    newStep: () => ({ kind: 'send_view', connectorId: '', screenId: '', recipients: [], resultVar: 'delivery' }),
    phrase: { texts: { send_view: 'mails a report to named people' } },
    fields: {
        connectorId: {
            options: 'mailboxConnector',
            hint: [`${NS}.hint_connector`, 'The mailbox of the owner the reports are sent from. Only the owner connects it, and a change here waits for the owner.'],
        },
        screenId: { label: [`${NS}.field_screen`, 'Screen to mail'], hint: [`${NS}.hint_screen`, 'Each person gets the totals of the measures this screen shows, read as that person: their role and row rules decide the numbers.'] },
        recipients: { label: [`${NS}.field_recipients`, 'Recipients (e-mail addresses)'], hint: [`${NS}.hint_recipients`, 'Members of your organisation who may open the screen. Anyone else gets nothing. Everyone can switch the reports off for themselves.'] },
        content: { label: [`${NS}.field_content`, 'What the mail holds'], hint: [`${NS}.hint_content`, '“screen”: the totals of the screen. “threshold”: only the name and the value of the measure a threshold crossed.'] },
        subject: { label: [`${NS}.field_subject`, 'Subject'] },
        message: { label: [`${NS}.field_message`, 'Sentence above the numbers'] },
        resultVar: { hint: [`${NS}.hint_result_var`, 'The variable that gets the counts: vars.<name>.sent, vars.<name>.refused and vars.<name>.reasons. Never an address.'] },
    },
};

export default entry;
