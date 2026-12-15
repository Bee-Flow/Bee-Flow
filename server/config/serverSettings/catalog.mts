import { choice, compile, flag } from './spec.mts';
import { workspace } from './workspace.mts';
import { automation } from './automation.mts';
import { studio } from './studio.mts';
import { analytics } from './analytics.mts';

const booleanWords = ['false', 'true'] as const;
const features = [
    flag('ENABLE_TASKS', true, booleanWords),
    flag('ENABLE_MONITORING', true, booleanWords),
    flag('ENABLE_MEETING_NOTES', true, booleanWords),
    flag('ENABLE_TEMPLATES', true, booleanWords),
    choice('DOCUMENT_PAGE_SIZE', 'A4', ['A4', 'Letter']),
];

export const settings = compile({ features, ...workspace, ...automation, ...studio, ...analytics });
