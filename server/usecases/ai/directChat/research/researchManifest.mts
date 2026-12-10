/**
 * What GET /api/ai/swarms/available lists (routes/ai/swarms.js): the one built-in investigation, in the shape the
 * list always had (id, name, icon, description, bestFor, notFor, phases), so the route and its clients are unchanged.
 */

export interface ResearchManifestPhase { id: string; name: string; description: string }
export interface ResearchManifest {
    id: 'research'; name: 'Investigate'; icon: string; description: string;
    bestFor: string; notFor: string; phases: ResearchManifestPhase[];
}

export const RESEARCH_MANIFEST: ReadonlyArray<ResearchManifest> = Object.freeze([
    Object.freeze({
        id: 'research',
        name: 'Investigate',
        icon: '/BeeFlow-logo-Icon-2026.svg',
        description: 'Plans an investigation, looks things up in several places at once and writes an answer with sources.',
        bestFor: 'Questions where several sources matter: rules and rates that change, comparisons, briefings, a decision with trade-offs.',
        notFor: 'Quick factual questions or short edits: use Fast or Thinking.',
        phases: [
            { id: 'plan', name: 'Plan', description: 'Decides what to look up and where' },
            { id: 'research', name: 'Research', description: 'Researchers look things up in parallel and take notes' },
            { id: 'review', name: 'Check', description: 'Checks the notes for gaps and conflicts and looks further where needed' },
            { id: 'write', name: 'Write', description: 'Writes the answer from the notes, with sources' },
        ],
    }) as ResearchManifest,
]);
