import type { ServerSetting, ServerSettings } from '@/api/queries/serverSettings';
import type { TranslateFn } from '@/hooks/useTranslation';
import { basicIdByField } from './basicChoices';

export type Filter = 'all' | 'saved' | 'pending' | 'installation';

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
        const basic = basicIdByField.get(name);
        const label = basic ? t('server_settings.basic.name.' + basic) : '';
        const search = normalise([name, title, detail, topic, label, setting?.environmentName, setting?.options?.join(' ')].join(' '));
        items.push({ group, name, title, detail, search, setting });
    }
    for (const setting of data.settings) add(setting.name, setting.group, setting);
    for (const [group, names] of Object.entries(data.reference)) {
        for (const name of names) add(name, group);
    }
    return items;
}

const savedHere = (item: Item) => item.setting?.override != null;
const pending = (item: Item) => !!item.setting?.pending;

export function filterCounts(items: Item[]) {
    return {
        saved: items.filter(savedHere).length,
        pending: items.filter(pending).length,
    };
}

export function matching(items: Item[], filter: Filter, topic: string, query: string): Item[] {
    const needle = normalise(query);
    const words = needle.split(' ').filter(Boolean);
    const result = items.filter(item => {
        if (topic && topic !== item.group) return false;
        // Keep installation names out of the editor. A search can still find a pasted key.
        if (filter === 'all' && !item.setting && (!needle || topic)) return false;
        if (filter === 'installation' && item.setting) return false;
        if (filter === 'saved' && !savedHere(item)) return false;
        if (filter === 'pending' && !pending(item)) return false;
        return words.every(word => item.search.includes(word));
    });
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
