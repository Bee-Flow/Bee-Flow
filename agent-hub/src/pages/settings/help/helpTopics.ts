// The how-to guides of Help: what you want to do, where you click for it (drawn by MenuPicture from the menu's own
// components) and the steps after that. A guide shows only for someone who has what it is about, by the same answers
// the menu uses (useHelpAccess), so nobody is sent to a place that is not in their menu.
import type { MoreId } from '@/authedApp/morePlaces';
import type { Place } from '@/components/shell/sidebar/navSelection';
import type { HelpAccess } from './useHelpAccess';

type Translate = (key: string, fallback?: string) => string;

/** A text of Help: its key and its English. */
export type Text = readonly [key: string, en: string];

/** One place to click, in one of the menus. */
export type Spot =
    /** The menu on the left: New chat, Search, a place, More, or a half of the switch at its top. */
    | { menu: 'sidebar'; row: 'new-chat' | 'search' | 'more' | 'studio' | 'admin' | Place }
    /** The panel More opens. */
    | { menu: 'more'; row: MoreId | 'settings' | 'all' }
    /** The menu under your name at the foot of the menu. */
    | { menu: 'account'; row: 'settings' | 'look' }
    /** A section of Settings (settingsNavItems NAV_ITEMS ids). */
    | { menu: 'settings'; id: 'preferences' | 'appearance' | 'memory' | 'notifications' | 'integrations' | 'help_support' };

export type HelpGroup = 'start' | 'work' | 'more' | 'settings' | 'build';

export interface HelpTopic {
    id: string;
    group: HelpGroup;
    title: Text;
    /** One line: what it is for. */
    intro: Text;
    /** Where to click, in order: one picture each. Empty when it is not a menu (the chat list, the bell). */
    route: readonly Spot[];
    /** What to do once there. */
    steps: readonly Text[];
    /** The page "Take me there" opens (a page name of the app's navigation). */
    page?: string;
    /** Only for someone who has this. */
    has?: (a: HelpAccess) => boolean;
}

const sidebar = (row: Extract<Spot, { menu: 'sidebar' }>['row']): Spot => ({ menu: 'sidebar', row });
const settings = (id: Extract<Spot, { menu: 'settings' }>['id']): Spot[] => [{ menu: 'account', row: 'settings' }, { menu: 'settings', id }];
const behindMore = (id: MoreId): Spot[] => [sidebar('more'), { menu: 'more', row: id }];
const hasMore = (id: MoreId) => (a: HelpAccess) => a.more.some((p) => p.id === id);

export const HELP_GROUPS: ReadonlyArray<{ id: HelpGroup; label: Text }> = [
    { id: 'start', label: ['help_member.group_start', 'Getting started'] },
    { id: 'work', label: ['help_member.group_work', 'Your work'] },
    { id: 'more', label: ['help_member.group_more', 'Behind More'] },
    { id: 'settings', label: ['help_member.group_settings', 'Your settings'] },
    { id: 'build', label: ['help_member.group_build', 'Building and managing'] },
];

export const HELP_TOPICS: readonly HelpTopic[] = [
    {
        id: 'chat', group: 'start', page: 'agents', route: [sidebar('new-chat')],
        title: ['help_member.how_chat.title', 'Ask Bee something'],
        intro: ['help_member.how_chat.intro', 'Bee answers questions, writes texts and works with your files.'],
        steps: [
            ['help_member.how_chat.step1', 'Type your question in the box at the bottom of the screen.'],
            ['help_member.how_chat.step2', 'Press Enter to send it. Shift and Enter together start a new line. On a phone, tap the arrow.'],
            ['help_member.how_chat.step3', 'Bee answers in the same chat. Ask a follow-up question there, and Bee keeps what you said before in mind.'],
            ['help_member.how_chat.step4', 'Want to stop an answer halfway? Click the stop button where the arrow was.'],
        ],
    },
    {
        id: 'files', group: 'start', page: 'agents', route: [sidebar('new-chat')],
        title: ['help_member.how_files.title', 'Ask Bee about a file'],
        intro: ['help_member.how_files.intro', 'Add a file to the chat, then ask what you want to know about it.'],
        steps: [
            ['help_member.how_files.step1', 'Click the + next to the box at the bottom.'],
            ['help_member.how_files.step2', 'Choose Upload files to add a file from your computer, or Add from Bee Flow and then From Documents for a file that is already in Bee Flow.'],
            ['help_member.how_files.step3', 'You can also drag a file onto the box, or paste it.'],
            ['help_member.how_files.step4', 'Type your question, for example "Summarise this in five points", and send it.'],
        ],
    },
    {
        id: 'create', group: 'start', page: 'agents', route: [sidebar('new-chat')],
        title: ['help_member.how_create.title', 'Let Bee make a document, spreadsheet or presentation'],
        intro: ['help_member.how_create.intro', 'Bee writes the file for you; you say what should be in it.'],
        steps: [
            ['help_member.how_create.step1', 'Click the + next to the box at the bottom and choose Create.'],
            ['help_member.how_create.step2', 'Choose Document, Spreadsheet or Presentation. Bee types the start of a sentence in the box.'],
            ['help_member.how_create.step3', 'Finish the sentence with what it should be about, and send it.'],
            ['help_member.how_create.step4', 'The file appears in the chat. Open it to read it, or ask Bee to change something.'],
        ],
    },
    {
        id: 'search', group: 'start', route: [sidebar('search')],
        title: ['help_member.how_search.title', 'Find a chat, document or meeting'],
        intro: ['help_member.how_search.intro', 'One search for everything you can open.'],
        steps: [
            ['help_member.how_search.step1', 'Or press Ctrl K (⌘ K on a Mac) anywhere in Bee Flow.'],
            ['help_member.how_search.step2', 'Type at least two letters of a title or of a word inside.'],
            ['help_member.how_search.step3', 'Click a filter such as Chats or Documents to see only those.'],
            ['help_member.how_search.step4', 'Click a result to open it, or choose one with the arrow keys and press Enter. Esc closes the search.'],
        ],
    },
    {
        id: 'chats', group: 'start', route: [],
        title: ['help_member.how_chats.title', 'Rename, pin or delete a chat'],
        intro: ['help_member.how_chats.intro', 'Your chats are listed under Chats in the menu, newest first.'],
        steps: [
            ['help_member.how_chats.step1', 'In the menu, point at a chat and click the three dots beside it, or right-click the chat.'],
            ['help_member.how_chats.step2', 'Choose Pin to top to keep it at the top, Rename to give it a clear name, or Labels to give it a coloured label.'],
            ['help_member.how_chats.step3', 'Choose Delete to remove it. Bee asks you to confirm, because a deleted chat cannot be brought back.'],
        ],
    },
    {
        id: 'agents', group: 'work', page: '/app/agents', route: [sidebar('agents')],
        title: ['help_member.how_agents.title', 'Work with an agent'],
        intro: ['help_member.how_agents.intro', 'An agent is a helper set up for one job, such as answering from your organisation\'s documents.'],
        steps: [
            ['help_member.how_agents.step1', 'Look through the agents, or type part of a name in Filter.'],
            ['help_member.how_agents.step2', 'Click an agent to start a chat with it.'],
            ['help_member.how_agents.step3', 'Click the heart on an agent to make it a favourite. Your favourites appear under Pinned in the menu, one click away.'],
        ],
    },
    {
        id: 'own_agent', group: 'work', page: '/app/agents', route: [sidebar('agents')], has: (a) => a.buildsAgents,
        title: ['help_member.how_own_agent.title', 'Make your own agent'],
        intro: ['help_member.how_own_agent.intro', 'Set up a helper for a job you do often.'],
        steps: [
            ['help_member.how_own_agent.step1', 'Click New agent at the top of the page.'],
            ['help_member.how_own_agent.step2', 'Describe what the agent should do and follow the steps on screen.'],
            ['help_member.how_own_agent.step3', 'Your agent appears under Made by me. To change it later, click Edit agent on its card.'],
        ],
    },
    {
        id: 'cowork', group: 'work', page: 'cowork', route: [sidebar('cowork')],
        title: ['help_member.how_cowork.title', 'Hand Bee a job'],
        intro: ['help_member.how_cowork.intro', 'In Cowork, Bee does a job for you: once, later, or again and again.'],
        steps: [
            ['help_member.how_cowork.step1', 'Under Ask Bee, write in one sentence what Bee should do and when, for example "Every Monday, summarise last week\'s e-mails from customers".'],
            ['help_member.how_cowork.step2', 'Bee tells you what it understood. Check it, change it with Edit if needed, and let it start.'],
            ['help_member.how_cowork.step3', 'Your jobs are listed under Assignments. What needs your answer is under Needs you, and the number next to Cowork in the menu counts it.'],
        ],
    },
    {
        id: 'documents', group: 'work', page: 'documents', route: [sidebar('documents')],
        title: ['help_member.how_documents.title', 'Create or upload a document'],
        intro: ['help_member.how_documents.intro', 'Your Word files, spreadsheets, presentations and notes, in one place.'],
        steps: [
            ['help_member.how_documents.step1', 'Click New.'],
            ['help_member.how_documents.step2', 'Choose Upload a file to add a file from your computer. It is kept exactly as it is.'],
            ['help_member.how_documents.step3', 'Or choose From a template, or Start empty and then Word, Excel or PowerPoint. The new file opens next to a chat with Bee.'],
            ['help_member.how_documents.step4', 'Click any file in the list to open it.'],
        ],
    },
    {
        id: 'edit_document', group: 'work', page: 'documents', route: [sidebar('documents')], has: (a) => !a.isMobile,
        title: ['help_member.how_edit_document.title', 'Let Bee change a document'],
        intro: ['help_member.how_edit_document.intro', 'Say what should change; Bee changes the document and keeps the old version.'],
        steps: [
            ['help_member.how_edit_document.step1', 'Open the document.'],
            ['help_member.how_edit_document.step2', 'Click Edit. A chat opens with the document beside it.'],
            ['help_member.how_edit_document.step3', 'Type what should change, for example "Make the introduction shorter", and send it.'],
            ['help_member.how_edit_document.step4', 'Bee saves the change as a new version of the document.'],
        ],
    },
    {
        id: 'projects', group: 'work', page: 'projects', route: [sidebar('projects')], has: (a) => a.projects,
        title: ['help_member.how_projects.title', 'Start a project and invite colleagues'],
        intro: ['help_member.how_projects.intro', 'A project keeps the chats, documents, tasks and meetings for one goal together.'],
        steps: [
            ['help_member.how_projects.step1', 'Click New project, give it a name and click Create project. Only you can see it until you add people.'],
            ['help_member.how_projects.step2', 'In the project, click Share at the top. Type a colleague\'s name, choose Editor or Viewer, and click Invite.'],
            ['help_member.how_projects.step3', 'Use the tabs Overview, Chats, Tasks, Meetings and Library to find everything of the project.'],
            ['help_member.how_projects.step4', 'To keep a project in your menu, click the three dots at the top of the project and choose Pin to sidebar.'],
        ],
    },
    {
        id: 'tasks', group: 'work', page: 'tasks', route: behindMore('tasks'), has: hasMore('tasks'),
        title: ['help_member.how_tasks.title', 'Keep track of your tasks'],
        intro: ['help_member.how_tasks.intro', 'Everything given to you, across all your projects.'],
        steps: [
            ['help_member.how_tasks.step1', 'Choose List, Board or Planning at the top to see your tasks the way you like.'],
            ['help_member.how_tasks.step2', 'Click New task (and choose the project if you have more than one), type a title and press Enter.'],
            ['help_member.how_tasks.step3', 'Click a task to set its due date, priority or who it is assigned to.'],
            ['help_member.how_tasks.step4', 'Tick the box in front of a task when it is done.'],
        ],
    },
    {
        id: 'meetings', group: 'work', page: 'meetings', route: behindMore('meetings'), has: hasMore('meetings'),
        title: ['help_member.how_meetings.title', 'Record a meeting and get the notes'],
        intro: ['help_member.how_meetings.intro', 'Bee writes the transcript, a summary and the action items.'],
        steps: [
            ['help_member.how_meetings.step1', 'Click New meeting, then Record audio. Allow the microphone when your browser asks.'],
            ['help_member.how_meetings.step2', 'Click the microphone to start. Click it again to stop when the meeting is over.'],
            ['help_member.how_meetings.step3', 'Have a recording already? Choose Upload a file instead.'],
            ['help_member.how_meetings.step4', 'Open the meeting when it is ready. Notes holds the summary and the action items; click Add to tasks to turn one into a task.'],
        ],
    },
    {
        id: 'bell', group: 'work', route: [],
        title: ['help_member.how_bell.title', 'See what waits for you'],
        intro: ['help_member.how_bell.intro', 'The bell next to your name at the bottom of the menu collects what is new and what waits for you.'],
        steps: [
            ['help_member.how_bell.step1', 'Click the bell. A number on it counts what waits for your answer.'],
            ['help_member.how_bell.step2', 'Needs you lists what waits for you; Updates lists what happened. Click one to open it.'],
            ['help_member.how_bell.step3', 'Click Mark all as read to clear the updates.'],
        ],
    },
    {
        id: 'apps', group: 'more', page: 'apps', route: behindMore('apps'), has: hasMore('apps'),
        title: ['help_member.how_apps.title', 'Open an application'],
        intro: ['help_member.how_apps.intro', 'Small tools your organisation made for you.'],
        steps: [
            ['help_member.how_apps.step1', 'Find the application, or type part of its name in Search apps.'],
            ['help_member.how_apps.step2', 'Click Open on its card.'],
        ],
    },
    {
        id: 'forms', group: 'more', page: 'forms', route: behindMore('forms'), has: hasMore('forms'),
        title: ['help_member.how_forms.title', 'Fill in a form'],
        intro: ['help_member.how_forms.intro', 'Forms your colleagues shared with you.'],
        steps: [
            ['help_member.how_forms.step1', 'Click the form you need.'],
            ['help_member.how_forms.step2', 'Fill in the fields and send it. What happens next is set up by whoever made the form.'],
        ],
    },
    {
        id: 'webpages', group: 'more', page: 'webpages', route: behindMore('webpages'), has: hasMore('webpages'),
        title: ['help_member.how_webpages.title', 'Open a webpage'],
        intro: ['help_member.how_webpages.intro', 'Pages made with Bee, to read and to share.'],
        steps: [
            ['help_member.how_webpages.step1', 'Click a page to open it.'],
        ],
    },
    {
        id: 'approvals', group: 'more', page: 'studio/approvals', route: behindMore('approvals'), has: hasMore('approvals'),
        title: ['help_member.how_approvals.title', 'Approve or reject a request'],
        intro: ['help_member.how_approvals.intro', 'Some steps wait for a person to decide. You find them here.'],
        steps: [
            ['help_member.how_approvals.step1', 'Waiting shows what waits for your decision. Click a request to open it.'],
            ['help_member.how_approvals.step2', 'Write your reason in Reason for your decision. A reason is needed to reject.'],
            ['help_member.how_approvals.step3', 'Click Approve to let it go on, or Reject to stop it.'],
        ],
    },
    {
        id: 'learning', group: 'more', page: 'learn', route: behindMore('learning'), has: hasMore('learning'),
        title: ['help_member.how_learning.title', 'Follow a lesson'],
        intro: ['help_member.how_learning.intro', 'Short lessons about Bee Flow, at your own pace.'],
        steps: [
            ['help_member.how_learning.step1', 'Choose a course.'],
            ['help_member.how_learning.step2', 'Click Continue with lesson to pick up where you left off, then Play.'],
            ['help_member.how_learning.step3', 'Click Practice for a few questions that check what you learned.'],
        ],
    },
    {
        id: 'pin_more', group: 'more', route: [sidebar('more')], has: (a) => a.more.length > 0 && !a.isMobile,
        title: ['help_member.how_pin_more.title', 'Keep a place in your menu'],
        intro: ['help_member.how_pin_more.intro', 'Use something behind More every day? Put it in the menu itself.'],
        steps: [
            ['help_member.how_pin_more.step1', 'In the panel that opens, point at the place you want.'],
            ['help_member.how_pin_more.step2', 'Click the pin on the right of it. The place now has its own row in the menu.'],
            ['help_member.how_pin_more.step3', 'Click the pin again to take it out of the menu.'],
            ['help_member.how_pin_more.step4', 'For anything else (a project, an agent, an app, a form), or a category or submenu of your own, click Add to your menu… at the bottom of the panel.'],
        ],
    },
    {
        id: 'account', group: 'settings', page: 'settings/preferences', route: settings('preferences'),
        title: ['help_member.how_account.title', 'Change your language, photo or password'],
        intro: ['help_member.how_account.intro', 'Your own account: how Bee Flow talks to you and how you sign in.'],
        steps: [
            ['help_member.how_account.step1', 'Choose your language under Language.'],
            ['help_member.how_account.step2', 'Click your photo to pick an emoji, upload a picture or remove it.'],
            ['help_member.how_account.step3', 'Under Sign-in and security, change your password, or click Enable to turn on two-factor authentication: after your password you then also enter a code from an app on your phone.'],
        ],
    },
    {
        id: 'look', group: 'settings', page: 'settings/appearance', route: [{ menu: 'account', row: 'look' }], has: (a) => !a.lookLocked,
        title: ['help_member.how_look.title', 'Switch between light and dark'],
        intro: ['help_member.how_look.intro', 'Choose how Bee Flow looks on every device you use.'],
        steps: [
            ['help_member.how_look.step1', 'Choose Light, Dark, or System to follow the setting of your device.'],
            ['help_member.how_look.step2', 'More choices, such as a colour theme, high contrast and the page Bee Flow opens on, are in Settings, under Appearance.'],
        ],
    },
    {
        id: 'memory', group: 'settings', page: 'settings/memory', route: settings('memory'),
        title: ['help_member.how_memory.title', 'See or delete what Bee remembers'],
        intro: ['help_member.how_memory.intro', 'Bee remembers things about you to help you better in later chats. You decide what stays.'],
        steps: [
            ['help_member.how_memory.step1', 'Click Manage memories to see everything Bee remembers. Change or delete a memory with the buttons next to it.'],
            ['help_member.how_memory.step2', 'Turn off Use memory to pause it: Bee then saves and uses nothing new.'],
            ['help_member.how_memory.step3', 'Click Delete all personal memories to start over.'],
        ],
    },
    {
        id: 'notifications', group: 'settings', page: 'settings/notifications', route: settings('notifications'),
        title: ['help_member.how_notifications.title', 'Choose which notifications you get'],
        intro: ['help_member.how_notifications.intro', 'Decide what you hear about in the bell, and for projects also by e-mail.'],
        steps: [
            ['help_member.how_notifications.step1', 'Each line is something that can happen. Turn its switch on or off.'],
            ['help_member.how_notifications.step2', 'Your choice is saved straight away.'],
        ],
    },
    {
        id: 'connections', group: 'settings', page: 'settings/integrations', route: settings('integrations'),
        title: ['help_member.how_connections.title', 'Connect your mail, calendar and files'],
        intro: ['help_member.how_connections.intro', 'Connect the systems you work in, so Bee can use them for you. You see the ones your organisation offers.'],
        steps: [
            ['help_member.how_connections.step1', 'Click Connect on the system you use, for example Microsoft 365 or Google Workspace.'],
            ['help_member.how_connections.step2', 'Sign in in the window that opens and allow access.'],
            ['help_member.how_connections.step3', 'To stop, click Disconnect on the same tile.'],
        ],
    },
    {
        id: 'studio', group: 'build', route: [sidebar('studio')], has: (a) => a.studio,
        title: ['help_member.how_studio.title', 'Build in Studio'],
        intro: ['help_member.how_studio.intro', 'Studio is where agents, automations, apps and knowledge are made.'],
        steps: [
            ['help_member.how_studio.step1', 'The menu now shows the parts of Studio you may use.'],
            ['help_member.how_studio.step2', 'Click a part, such as Agents or Automations, to see what is there and to make something new.'],
            ['help_member.how_studio.step3', 'Click Chat at the top of the menu to go back.'],
        ],
    },
    {
        id: 'admin', group: 'build', page: 'admin', route: [sidebar('admin')], has: (a) => a.admin,
        title: ['help_member.how_admin.title', 'Manage your organisation'],
        intro: ['help_member.how_admin.intro', 'The admin dashboard, with the pages you may manage.'],
        steps: [
            ['help_member.how_admin.step1', 'The menu now shows the dashboard pages you may open, such as People or Usage & monitoring.'],
            ['help_member.how_admin.step3', 'Click Chat at the top of the menu to go back.'],
            ['help_member.how_admin.step4', 'Open a page every day? Keep it in your own menu: click More, then Add to your menu…'],
        ],
    },
];

/** The guides this person has, in their order. */
export function topicsFor(access: HelpAccess): HelpTopic[] {
    return HELP_TOPICS.filter((topic) => !topic.has || topic.has(access));
}

/** The guides whose title, line or steps hold every word of the query, in the reader's language. */
export function matchTopics(t: Translate, topics: readonly HelpTopic[], query: string): HelpTopic[] {
    const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
    if (words.length === 0) return [...topics];
    return topics.filter((topic) => {
        const text = [topic.title, topic.intro, ...topic.steps].map((line) => t(...line)).join(' ').toLocaleLowerCase();
        return words.every((word) => text.includes(word));
    });
}
