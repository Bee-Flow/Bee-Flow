import type { SseHandler, SseHandlerMap } from '../handlerTypes';
import { applyResearchEvent, readResearchSnapshot, type ResearchEventName } from '../../research/researchModel';

/**
 * The Investigate tier: every `swarm_*` event folds into the research view on
 * the in-flight assistant message, through the shared model the phone uses too.
 */
function researchHandler(name: ResearchEventName): SseHandler {
    return (ctx, data, ids) => {
        const now = Date.now();
        ctx.setMessages(prev => prev.map(m => (m.id === ids.assistantMsgId
            ? { ...m, swarm: applyResearchEvent(readResearchSnapshot(m.swarm), name, data, now) }
            : m)));
    };
}

// Written out per event (not built from RESEARCH_EVENTS) so the phone's SSE lockstep test can read the names as
// text; swarm.test.ts holds the keys to RESEARCH_EVENTS.
export const swarmHandlers: SseHandlerMap = {
    swarm_started: researchHandler('swarm_started'),
    swarm_phase_started: researchHandler('swarm_phase_started'),
    swarm_phase_completed: researchHandler('swarm_phase_completed'),
    swarm_plan: researchHandler('swarm_plan'),
    swarm_worker_started: researchHandler('swarm_worker_started'),
    swarm_worker_tool: researchHandler('swarm_worker_tool'),
    swarm_worker_completed: researchHandler('swarm_worker_completed'),
    swarm_sources: researchHandler('swarm_sources'),
    swarm_review: researchHandler('swarm_review'),
    swarm_completed: researchHandler('swarm_completed'),
};
