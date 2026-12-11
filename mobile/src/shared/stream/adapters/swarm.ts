/**
 * The Investigate tier's events, for direct chat.
 *
 * An Investigate turn streams its plan, its researchers and its check as `swarm_*` events, then writes the answer
 * through the ordinary chat events (`content`, `thinking`, tool frames): those belong to the shared answer table.
 * The `swarm_*` events carry only the run's progress, folded by the mirrored research model, which is the web's
 * own (never hand-ported), so both clients read the same rules.
 */

import type { FrameAdapter, FrameHandler } from '../chatFrameReducer';
import { applyResearchEvent, RESEARCH_EVENTS, type ResearchView } from '../mirror/researchModel';

interface ResearchTurn {
    research: ResearchView | null;
}

const researchFrame = (name: string): FrameHandler<ResearchTurn> => (turn, d) => {
    const next = applyResearchEvent(turn.research, name, d, Date.now());
    if (next === turn.research) return false;
    turn.research = next;
};

export const SWARM_FRAMES: FrameAdapter<ResearchTurn> = Object.fromEntries(
    RESEARCH_EVENTS.map((name) => [name, researchFrame(name)]),
);
