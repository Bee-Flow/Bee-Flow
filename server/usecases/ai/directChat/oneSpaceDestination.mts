/** Resolve human-readable destinations through the account's own scoped
 * tools. Check twice, before presenting the card and at confirmation. */
import { z } from 'zod';
import { pageLine } from '../../../core/conversation/oneSpacePage.mts';

type Args = Record<string, unknown>;
type Read = (name: string, args: Args) => Promise<Args>;
export const prerequisites = new Map([
    ['nextcloud_create_folder', 'nextcloud_list_files'],
    ['nextcloud_calendar_create_event', 'nextcloud_calendar_list'],
    ['nextcloud_tasks_create', 'nextcloud_tasks_list_lists'],
    ['nextcloud_tasks_update', 'nextcloud_tasks_list_lists'],
    ['nextcloud_tasks_complete', 'nextcloud_tasks_list_lists'],
    ['nextcloud_tasks_delete', 'nextcloud_tasks_list_lists'],
    ['nextcloud_talk_send_message', 'nextcloud_talk_list_rooms'],
]);

const safeSegment = (s: string) => !!s && s === s.trim() && s !== '.' && s !== '..' && !/[\\/%?#]/.test(s);
const iso = z.iso.datetime({ offset: true });
const day = z.iso.date();

function simpleEvent(args: Args): boolean {
    const { start, end, allDay } = args;
    const parser = allDay ? day : iso;
    return Object.keys(args).every(key => ['start', 'end', 'calendar', 'summary', 'allDay', 'description', 'location'].includes(key))
        && typeof start === 'string' && typeof end === 'string'
        && parser.safeParse(start).success && parser.safeParse(end).success && Date.parse(start) < Date.parse(end);
}

function taskFields(args: Args): boolean {
    const { due, priority } = args;
    if (due !== undefined && !day.safeParse(due).success && !iso.safeParse(due).success) return false;
    return priority === undefined || (typeof priority === 'number' && Number.isInteger(priority) && priority >= 0 && priority <= 9);
}

async function folder(args: Args, read: Read): Promise<string | null> {
    const path = args.path;
    if (typeof path !== 'string' || !path.startsWith('/') || !path.slice(1).split('/').every(safeSegment)) return null;
    const parent = path.slice(0, path.lastIndexOf('/')) || '/';
    const result = await read('nextcloud_list_files', { path: parent });
    if (result.path !== parent || !Array.isArray(result.items) || result.items.some(item => item?.path === path)) return null;
    return 'Nextcloud Files';
}

/** Empty means the other native tool has no DAV destination to verify.
 * Null means it had one but access, identity or input could not be verified. */
export async function destinationOf(name: string, args: Args, read: Read): Promise<string | null> {
    if (name === 'nextcloud_create_folder') return folder(args, read);
    const discovery = prerequisites.get(name);
    if (!discovery || discovery === 'nextcloud_talk_list_rooms') return '';
    const calendar = discovery === 'nextcloud_calendar_list';
    const slug = calendar ? args.calendar : args.list;
    if (typeof slug !== 'string' || !safeSegment(slug)) return null;
    if (!(calendar ? simpleEvent(args) : taskFields(args))) return null;
    const data = await read(discovery, {});
    return destinationName(calendar, data, slug);
}

function destinationName(calendar: boolean, data: Args, slug: string): string | null {
    const choices = calendar ? data.calendars : data.lists;
    if (!Array.isArray(choices)) return null;
    const matched = choices.filter(item => item?.slug === slug);
    const item = matched[0];
    if (matched.length !== 1 || item?.writable !== true || (!calendar && item?.supportsTasks !== true)) return null;
    const label = pageLine(160).safeParse(item.displayName);
    if (!label.success) return null;
    return (calendar ? 'Calendar · No invitations · ' : 'Task list · ') + label.data;
}
