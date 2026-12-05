// The admin dashboard's System agents page (admin/agents/system): the built-in
// agents this server runs for its own tasks, in the agent designer. The frame
// (AdminPage) names the page, so the designer draws no heading of its own. An
// organisation's own agents are built in Studio → Agents, not here.

import AgentDesigner, { type AgentDesignerProps } from './AgentDesigner/index';

export default function SystemAgentsPanel({ hasPermission }: Pick<AgentDesignerProps, 'hasPermission'>) {
    return (
        <div className="relative h-full">
            <div className="absolute inset-0">
                <AgentDesigner key="system-agents" embedded onBack={null} systemMode hasPermission={hasPermission} />
            </div>
        </div>
    );
}
