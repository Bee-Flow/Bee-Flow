/**
 * The three tabs of a meeting's page (redesign 5.6): Notes (summary, decisions,
 * action items), Transcript (with the meeting statistics folded away at the
 * bottom), Recording (the player, or why there is none).
 */
export const TABS = Object.freeze({
    NOTES: 'notes',
    TRANSCRIPT: 'transcript',
    RECORDING: 'recording',
} as const);

export type MeetingTab = typeof TABS[keyof typeof TABS];

export const TAB_ORDER: readonly MeetingTab[] = [TABS.NOTES, TABS.TRANSCRIPT, TABS.RECORDING];
