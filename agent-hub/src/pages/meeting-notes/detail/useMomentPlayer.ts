// A jump to a moment of a meeting (a timestamp in its notes or transcript), and which tab of the meeting
// page is open.

import React from 'react';
import { parseTimestampToSeconds } from '../lib/format';
import { TABS, TAB_ORDER, type MeetingTab } from './meetingTabs';
import type { MeetingNote } from './meetingDetailTypes';
import type useMeetingPaneState from './useMeetingPaneState';

type Panes = Pick<ReturnType<typeof useMeetingPaneState>, 'tab' | 'setTab' | 'player'>;

export const tabOf = (raw: string): MeetingTab => ((TAB_ORDER as readonly string[]).includes(raw) ? raw as MeetingTab : TABS.NOTES);

/**
 * A jump to a moment (a timestamp in the notes or the transcript). From the Notes tab it opens the player above
 * the notes, which stays on Notes, and plays from there once the player is ready; without audio it opens the
 * Recording tab, which says why. Elsewhere the player is already there.
 */
export function useMomentPlayer(data: MeetingNote | null | undefined, panes: Panes) {
    const pendingSeek = React.useRef<number | null>(null);
    const [notesPlayerFor, setNotesPlayerFor] = React.useState<string | null>(null);
    const notesPlayer = !!data && notesPlayerFor === data.id;
    const seek = (tsOrSec: number | string) => {
        if (!data) return;
        if (tabOf(panes.tab) !== TABS.NOTES || notesPlayer) { panes.player.seek(tsOrSec); return; }
        pendingSeek.current = typeof tsOrSec === 'number' ? tsOrSec : parseTimestampToSeconds(tsOrSec);
        if (data.audio && data.audio.available === false) panes.setTab(TABS.RECORDING);
        else setNotesPlayerFor(data.id);
    };
    const onPlayerReady = (handle: { seek: (sec: number) => void }) => {
        panes.player.onPlayerReady(handle);
        if (pendingSeek.current !== null) { handle.seek(pendingSeek.current); pendingSeek.current = null; }
    };
    // The player on Notes closes again (it opened for one moment; the notes are what the tab is for).
    const closeNotesPlayer = () => setNotesPlayerFor(null);
    return { notesPlayer, seek, onPlayerReady, closeNotesPlayer };
}
