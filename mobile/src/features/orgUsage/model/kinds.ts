/**
 * What the Adoption report calls a Studio kind and the noun of its usage
 * signal. Ported from agent-hub adoption/kindMeta.ts (names only: the phone
 * draws a kind by its colour tile elsewhere); `kinds.lockstep.test.ts` pins it.
 */

import type { TranslateFn } from '@/core/i18n';

interface Entry {
    labelKey: string;
    labelFallback: string;
}

const KIND_TABLE: Readonly<Record<string, Entry>> = {
    agent: { labelKey: 'adoption.kind_agent', labelFallback: 'Agents' },
    automation: { labelKey: 'adoption.kind_automation', labelFallback: 'Automations' },
    form: { labelKey: 'adoption.kind_form', labelFallback: 'Forms' },
    app: { labelKey: 'adoption.kind_app', labelFallback: 'Apps' },
    datatable: { labelKey: 'adoption.kind_datatable', labelFallback: 'Datatables' },
    kb: { labelKey: 'adoption.kind_kb', labelFallback: 'Knowledge bases' },
    skill: { labelKey: 'adoption.kind_skill', labelFallback: 'Skills' },
    webpage: { labelKey: 'adoption.kind_webpage', labelFallback: 'Webpages' },
    document: { labelKey: 'adoption.kind_document', labelFallback: 'Documents' },
    meeting: { labelKey: 'adoption.kind_meeting', labelFallback: 'Meeting notes' },
    playbook: { labelKey: 'adoption.kind_playbook', labelFallback: 'Playbooks' },
    solution: { labelKey: 'adoption.kind_solution', labelFallback: 'Solutions' },
    cowork: { labelKey: 'adoption.kind_cowork', labelFallback: 'Cowork' },
    project: { labelKey: 'adoption.kind_project', labelFallback: 'Projects' },
};

const USAGE_TABLE: Readonly<Record<string, Entry>> = {
    conversations: { labelKey: 'adoption.usage_conversations', labelFallback: 'conversations' },
    runs: { labelKey: 'adoption.usage_runs', labelFallback: 'runs' },
    submissions: { labelKey: 'adoption.usage_submissions', labelFallback: 'submissions' },
    action_runs: { labelKey: 'adoption.usage_action_runs', labelFallback: 'action runs' },
    activations: { labelKey: 'adoption.usage_activations', labelFallback: 'activations' },
    public_views: { labelKey: 'adoption.usage_public_views', labelFallback: 'public views' },
    recordings: { labelKey: 'adoption.usage_recordings', labelFallback: 'recordings' },
    activities: { labelKey: 'adoption.usage_activities', labelFallback: 'activities' },
    cowork_runs: { labelKey: 'adoption.usage_cowork_runs', labelFallback: 'runs' },
};

export const KIND_GROUP: Readonly<Record<string, 'build' | 'ai' | 'bundle'>> = {
    automation: 'build', datatable: 'build', app: 'build', webpage: 'build', document: 'build', form: 'build', project: 'build',
    agent: 'ai', skill: 'ai', kb: 'ai', meeting: 'ai', cowork: 'ai',
    playbook: 'bundle', solution: 'bundle',
};

export const KIND_KEYS: readonly string[] = Object.keys(KIND_TABLE);
export const USAGE_LABELS: readonly string[] = Object.keys(USAGE_TABLE);

/** The translated name of a kind; an unknown kind keeps its raw id. */
export function kindLabel(kind: string, t: TranslateFn): string {
    const entry = KIND_TABLE[kind];
    return entry ? t(entry.labelKey, entry.labelFallback) : kind;
}

/** The noun of a usage signal ("conversations", "runs", …). */
export function usageNoun(label: string, t: TranslateFn): string {
    const entry = USAGE_TABLE[label];
    return entry ? t(entry.labelKey, entry.labelFallback) : label;
}
