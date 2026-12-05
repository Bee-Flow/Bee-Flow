import { useOptionalSession } from '@/authedApp/SessionContext';
import useMeetingsOpen from '@/authedApp/useMeetingsOpen';
import useProjectsAvailable from '@/hooks/useProjectsAvailable';
import { useTranslation } from '@/hooks/useTranslation';

const DOCS_URL = 'https://github.com/Bee-Flow/Bee-Flow/tree/main/docs/docs';

/**
 * What each main part of Bee Flow is for and where to find it, in one or two sentences each. Only the parts this
 * person has: a line about Projects, Tasks or Meetings would send someone to a place that is not in their menu.
 */
export default function HelpGuide() {
    const { t } = useTranslation();
    const user = useOptionalSession()?.user;
    const projects = useProjectsAvailable(user);
    const meetings = useMeetingsOpen();
    const parts: Array<[id: string, text: string]> = [
        ['chat', t('help_member.chat', 'Chat: ask Bee anything, or let it work with your files. Start with New chat in the menu on the left.')],
        ['search', t('help_member.search', 'Search: find chats, meetings, documents, projects and tasks by their title or the words inside. Press Ctrl K anywhere.')],
        ['agents', t('help_member.agents', 'Agents: ready-made helpers for a specific job, such as answering from your own documents. Open Agents in the menu.')],
        ['cowork', t('help_member.cowork', 'Cowork: hand Bee a job and come back for the result. What waits for you shows next to Cowork in the menu.')],
        ['documents', t('help_member.documents', 'Documents: your Word files, spreadsheets, presentations and notes, and the templates to start from. Open Documents in the menu.')],
        ...(projects ? [
            ['projects', t('help_member.projects', 'Projects: one place for a goal with colleagues, with its chats, documents and tasks. Open Projects in the menu.')],
            ['tasks', t('help_member.tasks', 'Tasks: everything assigned to you across your projects, as a list, a board or a planning. Open Tasks in the menu.')],
        ] as Array<[string, string]> : []),
        ...(meetings ? [['meetings', t('help_member.meetings', 'Meetings: record a meeting and get the notes and action items. Open Meetings in the menu.')]] as Array<[string, string]> : []),
        ['approvals', t('help_member.approvals', 'Approvals: what waits for your decision and what you decided before. Open More in the menu and choose Approvals.')],
    ];
    return (
        <section aria-labelledby="help-guide" data-testid="help-guide">
            <h2 id="help-guide" className="m-0 text-base font-semibold text-[var(--text-primary)]">{t('help_member.heading', 'Help')}</h2>
            <p className="m-0 mt-1 text-sm text-[var(--text-muted)]">{t('help_member.intro', 'What each part of Bee Flow is for, and where you find it.')}</p>
            <ul className="m-0 mt-3 flex list-none flex-col gap-2 p-0 text-sm text-[var(--text-secondary)]">
                {parts.map(([id, text]) => <li key={id} data-testid={`help-guide-${id}`}>{text}</li>)}
            </ul>
            <a className="mt-3 inline-block text-sm text-[var(--text-secondary)] underline" href={DOCS_URL} target="_blank" rel="noreferrer" data-testid="help-guide-docs">
                {t('help_member.docs_link', 'Read the full documentation')}
            </a>
        </section>
    );
}
