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

const mcpAccess = [
    flag('INTEGRATIONS_MCP_ENABLED', true, ['0', '1']),
    flag('STUDIO_MCP_ENABLED', false, ['0', '1']),
    flag('AUTOMATION_MCP_ENABLED', false, ['0', '1']),
    flag('CMS_MCP_ENABLED', false, ['0', '1']),
];

export const settings = compile({ features, mcpAccess, ...workspace, ...automation, ...studio, ...analytics });
