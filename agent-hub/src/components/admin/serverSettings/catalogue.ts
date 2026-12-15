import type { ServerSetting, ServerSettings } from '@/api/queries/serverSettings';
import type { TranslateFn } from '@/hooks/useTranslation';

export type Filter = 'common' | 'all' | 'editable' | 'custom' | 'pending' | 'reference';

const common = [
    'ENABLE_MEETING_NOTES', 'ENABLE_TEMPLATES', 'DOCUMENT_PAGE_SIZE',
    'CHAT_DRAFT_FILE_MAX_BYTES', 'CHAT_DRAFT_FILE_TTL_HOURS', 'DIRECT_CHAT_RPM', 'IMAGE_GEN_RPM',
    'DOCUMENTS_FILE_MAX_MB', 'DRIVE_OPEN_MAX_MB', 'OFFICE_PREVIEW_TTL_DAYS',
    'WEB_SEARCH_IMAGES_PER_SEARCH', 'WEB_SEARCH_FETCH_TIMEOUT_MS', 'WEB_SEARCH_SITE_ICONS',
    'AUTOMATION_FOREACH_MAX_CONCURRENCY', 'AUTOMATION_RUN_RETENTION_DAYS',
];

export interface Item {
    group: string;
    name: string;
    title: string;
    detail: string;
    search: string;
    setting?: ServerSetting;
}

const normalise = (value: string) => value.toLowerCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

export function catalogue(data: ServerSettings, t: TranslateFn) {
    const items: Item[] = [];
    function add(name: string, group: string, setting?: ServerSetting) {
        const title = t('server_settings.var.' + name, name);
        const detail = setting ? t('server_settings.help.' + name, '') : '';
        const topic = t('server_settings.group.' + group, group);
        const search = normalise([name, title, detail, topic, setting?.environmentName, setting?.options?.join(' ')].join(' '));
        items.push({ group, name, title, detail, search, setting });
    }
    for (const setting of data.settings) add(setting.name, setting.group, setting);
    for (const [group, names] of Object.entries(data.reference)) {
        for (const name of names) add(name, group);
    }
    return items;
}

const customised = (item: Item) => item.setting?.override != null;
const pending = (item: Item) => !!item.setting?.pending;

export function filterCounts(items: Item[]) {
    return {
        all: items.length,
        editable: items.filter(i => i.setting).length,
        common: items.filter(i => common.includes(i.name)).length,
        custom: items.filter(customised).length,
        pending: items.filter(pending).length,
        reference: items.filter(i => !i.setting).length,
    };
}

export function matching(items: Item[], filter: Filter, topic: string, query: string): Item[] {
    const needle = normalise(query);
    const words = needle.split(' ').filter(Boolean);
    const result = items.filter(item => {
        if (topic && topic !== item.group) return false;
        if (filter === 'common' && !common.includes(item.name)) return false;
        if (filter === 'reference' && item.setting) return false;
        if (filter === 'editable' && !item.setting) return false;
        if (filter === 'custom' && !customised(item)) return false;
        if (filter === 'pending' && !pending(item)) return false;
        return words.every(word => item.search.includes(word));
    });
    if (filter === 'common') result.sort((a, b) => common.indexOf(a.name) - common.indexOf(b.name));
    // Place a pasted variable before longer keys that contain the same words.
    if (needle) {
        const exact = result.findIndex(item => normalise(item.name) === needle);
        if (exact > 0) result.unshift(...result.splice(exact, 1));
    }
    return result;
}

export function sections(items: Item[]) {
    const grouped = new Map<string, Item[]>();
    for (const item of items) {
        const group = grouped.get(item.group) ?? [];
        group.push(item);
        grouped.set(item.group, group);
    }
    return Array.from(grouped);
}
