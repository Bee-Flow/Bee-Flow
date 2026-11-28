/**
 * The sidebar's chat history, grouped the way ChatGPT and Claude do: Today,
 * Yesterday, Previous 7 days, Previous 30 days, then one group per month
 * (with the year once it is not the current one). Newest first; pinned chats
 * are not in here, they have their own section above.
 */
import type { TranslateFn } from '@/hooks/useTranslation';
import type { SidebarConversation } from './sidebarConversations';

export interface ChatHistoryGroup {
    id: string;
    label: string;
    items: SidebarConversation[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

const stamp = (c: SidebarConversation): number => {
    const raw = c.updated_at || c.created_at;
    return raw ? new Date(raw).getTime() : 0;
};

export function groupChatHistory(convs: readonly SidebarConversation[], t: TranslateFn, locale: string, now = new Date()): ChatHistoryGroup[] {
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const groups: ChatHistoryGroup[] = [];
    const byKey = new Map<string, ChatHistoryGroup>();
    const put = (key: string, label: () => string, c: SidebarConversation) => {
        let g = byKey.get(key);
        if (!g) { g = { id: key, label: label(), items: [] }; byKey.set(key, g); groups.push(g); }
        g.items.push(c);
    };
    for (const c of [...convs].sort((a, b) => stamp(b) - stamp(a))) {
        const d = new Date(stamp(c));
        const dayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate());
        // Rounded: both ends are local midnights, and a day a clock goes forward is 23 hours long.
        const diff = Math.round((todayStart.getTime() - dayStart.getTime()) / DAY_MS);
        if (diff <= 0) put('today', () => t('sidebar.today', 'Today'), c);
        else if (diff === 1) put('yesterday', () => t('sidebar.yesterday', 'Yesterday'), c);
        else if (diff <= 7) put('week', () => t('shell.history.last_7_days', 'Previous 7 days'), c);
        else if (diff <= 30) put('month', () => t('shell.history.last_30_days', 'Previous 30 days'), c);
        else {
            const sameYear = d.getFullYear() === now.getFullYear();
            put(`${d.getFullYear()}-${d.getMonth()}`, () => new Intl.DateTimeFormat(locale, sameYear ? { month: 'long' } : { month: 'long', year: 'numeric' }).format(d), c);
        }
    }
    return groups;
}
