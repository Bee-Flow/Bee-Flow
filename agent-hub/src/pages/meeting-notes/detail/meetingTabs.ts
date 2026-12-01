/**
 * The tabs of a meeting's page (redesign 5.6; Insights back as its own tab in the parity round of 2026-11-28):
 * Notes (summary, action items, decisions, questions), Transcript, Insights (who spoke, flow, topics, follow-up),
 * Recording (the full player, or why there is none).
 */
export const TABS = Object.freeze({
    NOTES: 'notes',
    TRANSCRIPT: 'transcript',
    INSIGHTS: 'insights',
    RECORDING: 'recording',
} as const);

export type MeetingTab = typeof TABS[keyof typeof TABS];

export const TAB_ORDER: readonly MeetingTab[] = [TABS.NOTES, TABS.TRANSCRIPT, TABS.INSIGHTS, TABS.RECORDING];

/** The tab a meeting's address names (`?tab=transcript`): Notes for anything else. */
export function tabFromSearch(search: string): MeetingTab {
    const wanted = new URLSearchParams(search).get('tab');
    return TAB_ORDER.find((tab) => tab === wanted) ?? TABS.NOTES;
}

/** The query string that names a tab: none for Notes, which is what an address without one opens. */
export function searchWithTab(search: string, tab: string): string {
    const params = new URLSearchParams(search);
    if (tab === TABS.NOTES) params.delete('tab');
    else params.set('tab', tab);
    const next = params.toString();
    return next ? `?${next}` : '';
}
