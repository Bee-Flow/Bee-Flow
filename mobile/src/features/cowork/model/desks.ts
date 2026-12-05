/**
 * Desks: tasks of different owners that hand work to each other (server usecases/coworkDesks.mts). From one task's
 * screen its owner accepts or declines an invitation, chooses which desk role decides its questions, lets a
 * colleague's task that starts after it receive each result (or stops that), and takes it off the desk.
 */

export interface PlannedAfter {
    id: string;
    title: string;
    ownerName: string;
}

/** The desk a task is on or invited to. */
export interface ItemDesk {
    id: string;
    name: string;
    accepted: boolean;
    deskRole: string | null;
    invitedBy: string | null;
    plannedAfter: PlannedAfter | null;
}

export type HandOff = 'allowed' | 'waiting';

export interface DeskMember {
    scheduleId: string;
    title: string;
    ownerName: string;
    mine: boolean;
    accepted: boolean;
    after: string | null;
    deskRole: string | null;
    handOff: HandOff | null;
    decidesHandOff: boolean;
}

export interface DeskView {
    desk: { id: string; name: string; isOwner: boolean; ownerName: string };
    members: DeskMember[];
    /** The desk's role names; who holds them is the desk maker's business. */
    roles: string[];
}

/** How the start an accepted invitation carried went; the acceptance stands either way. */
export interface PlannedStart {
    afterTitle: string;
    applied: boolean;
    reason: string | null;
}

/** A colleague's task that starts after this one, whose hand-off this task's owner decides (the web's PassBody). */
export function followersOf(view: DeskView | null | undefined, itemId: string): DeskMember[] {
    return (view?.members ?? []).filter((m) => m.after === itemId && m.decidesHandOff && m.handOff !== null);
}
