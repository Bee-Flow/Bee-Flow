import { useCallback, useState } from 'react';
import { searchWithTab, tabFromSearch, type MeetingTab } from './meetingTabs';

/**
 * The open tab of a meeting, kept in the address (`?tab=transcript`) so a reload or a shared link lands
 * on the same tab. The address is rewritten in place (no history entry per tab, like the page's other
 * bookkeeping); `resetFromAddress` is for when another meeting opens, whose address names its own tab.
 */
export default function useMeetingTab() {
    const [tab, setTabState] = useState<MeetingTab>(() => tabFromSearch(window.location.search));
    const setTab = useCallback((next: MeetingTab) => {
        setTabState(next);
        const search = searchWithTab(window.location.search, next);
        if (search !== window.location.search) window.history.replaceState(window.history.state, '', `${window.location.pathname}${search}${window.location.hash}`);
    }, []);
    const resetFromAddress = useCallback(() => setTabState(tabFromSearch(window.location.search)), []);
    return { tab, setTab, resetFromAddress };
}
