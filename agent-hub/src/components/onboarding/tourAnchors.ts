// Central registry of every [data-tour] anchor a lesson can spotlight.
//
// WHY THIS EXISTS: a tour step that targets an element which isn't currently in the
// DOM silently falls back to a centered card — the "sometimes the GUI step doesn't
// work" complaint. The worst offenders live inside the Agent Designer, which renders
// its sections by `activeSection` state: the anchor only exists when the right
// section is open. This registry records, for each anchor, WHAT must be true for it
// to render (which Designer section, whether the sidebar must be open). The engine
// reads it to REVEAL that context before targeting, and a build-time test asserts
// every anchor a lesson references is registered (so a rename fails CI, not a user).
//
// reveal:
//   sidebar:true        — dispatch TOUR_ENSURE_SIDEBAR_EVENT first (rail auto-collapses)
//   designerSection:'…' — dispatch TOUR_OPEN_DESIGNER_SECTION first (open that section)

import type { TourAnchor } from '../../api/lessons.types';

export const TOUR_ANCHORS: Record<string, TourAnchor> = {
    'nav-new-chat': { selector: '[data-tour="nav-new-chat"]', owner: 'Sidebar.jsx', reveal: { sidebar: true } },
    'nav-cowork': { selector: '[data-tour="nav-cowork"]', owner: 'Sidebar.jsx', reveal: { sidebar: true } },
    // Studio is the right half of the Chat | Studio switch in the sidebar's header (shell/sidebar/ShellRail.tsx).
    'nav-studio': { selector: '[data-tour="nav-studio"]', owner: 'shell/sidebar/ShellRail.tsx', reveal: { sidebar: true } },
    'nav-agents': { selector: '[data-tour="nav-agents"]', owner: 'Sidebar.jsx', reveal: { sidebar: true } },
    // The places of the sidebar (shell/sidebar/sidebarNav.tsx buildPlaces, drawn by NavRow as data-tour="nav-<key>").
    // Projects only renders for someone who has it; the lessons that point at it carry that gate.
    // The chat list (the whole history) under the places: there is no Chats place any more.
    'sidebar-chats': { selector: '[data-tour="sidebar-chats"]', owner: 'shell/sidebar/RecentChats.tsx', reveal: { sidebar: true } },
    'nav-projects': { selector: '[data-tour="nav-projects"]', owner: 'shell/sidebar/NavRow.tsx', reveal: { sidebar: true } },
    // Meetings is under More (shell/sidebar/MorePanel.tsx): its own row when the person keeps it in the menu, else More.
    'nav-meetings': { selector: '[data-tour="nav-meetings"]', elsewhere: '[data-tour="nav-toolbox"]', owner: 'shell/sidebar/OwnRows.tsx', reveal: { sidebar: true } },
    // More: the applications, the forms, the webpages and the rest.
    'nav-toolbox': { selector: '[data-tour="nav-toolbox"]', owner: 'shell/sidebar/MorePanel.tsx', reveal: { sidebar: true } },
    'account': { selector: '[data-tour="account"]', owner: 'Sidebar.jsx', reveal: { sidebar: true } },
    'settings-nav-preferences': { selector: '[data-testid="settings-nav-preferences"]', owner: 'Settings nav', reveal: {} },

    'chat-composer': { selector: '[data-tour="chat-composer"]', owner: 'InputArea.jsx', reveal: {} },
    'agent-wizard-prompt': { selector: '[data-tour="agent-wizard-prompt"]', owner: 'AgentWizard/index.jsx', reveal: {}, ephemeral: true },

    // Agent Designer — these only render when their section is the active one.
    'agent-system-prompt': { selector: '[data-tour="agent-system-prompt"]', owner: 'AgentDesigner/sections/IdentitySection.jsx', reveal: { designerSection: 'identity' } },
    'agent-tools': { selector: '[data-tour="agent-tools"]', owner: 'AgentDesigner/sections/ToolsSection.jsx', reveal: { designerSection: 'tools' } },
    'agent-knowledge': { selector: '[data-tour="agent-knowledge"]', owner: 'knowledge/KnowledgePanel.jsx (Designer knowledge section)', reveal: { designerSection: 'knowledge' } },

    'skill-create': { selector: '[data-tour="skill-create"]', owner: 'skills/SkillsGrid.jsx', reveal: {} },
    'knowledge-create': { selector: '[data-tour="knowledge-create"]', owner: 'Studio/KnowledgeStudio/KnowledgeOverview.jsx', reveal: {} },
    'integration-card': { selector: '[data-tour="integration-card"]', owner: 'settings/IntegrationsSection.jsx', reveal: {} },
    'memory-manage': { selector: '[data-tour="memory-manage"]', owner: 'settings/MemorySection.tsx', reveal: {} },
    'automation-create': { selector: '[data-tour="automation-create"]', owner: 'automation/index.jsx', reveal: {} },
    'usage-summary': { selector: '[data-tour="usage-summary"]', owner: 'admin/monitoring/index.tsx', reveal: {} },

    // Automations start screen (visible when no automation is selected).
    'automation-start-tabs': { selector: '[data-tour="automation-start-tabs"]', owner: 'Studio/AutomationsStudio/AutomationsLauncher.jsx', reveal: {} },
    // The "Building blocks" group in the automations list (sidebar), where reusable Steps live.
    'automation-building-blocks': { selector: '[data-tour="automation-building-blocks"]', owner: 'Studio/AutomationsStudio/BuildingBlocksGroup.tsx', reveal: {} },

    // Cowork home (/app/cowork): Bee's input under the orb, where new work is described, and the confirmation Bee shows
    // of what she understood, which only renders after a sentence was sent. "Set it up yourself" (/app/cowork/new)
    // carries the same two anchors on its box and its review (cowork/assignments/NewAssignment.tsx,
    // cowork/assignments/AssignmentReview.tsx), and so does the chat's Cowork mode on its older composer and its
    // chips (cowork/CoworkComposer.tsx, cowork/CoworkOptionsBar.tsx).
    'cowork-composer': { selector: '[data-tour="cowork-composer"]', owner: 'cowork/assignments/CoworkLibrary.tsx', reveal: {} },
    'cowork-options': { selector: '[data-tour="cowork-options"]', owner: 'cowork/CoworkConfirmCard.tsx', reveal: {}, ephemeral: true },
};

// All registered selectors (for the validator test).
export const KNOWN_SELECTORS = new Set<string>(Object.values(TOUR_ANCHORS).map((a) => a.selector));

/** Where an anchor's thing is found when the anchor itself is not drawn (Meetings, under More), or null. */
export function elsewhereOf(selector: string | null | undefined): string | null {
    return Object.values(TOUR_ANCHORS).find((a: TourAnchor) => a.selector === selector)?.elsewhere ?? null;
}

// Reveal directives for a given target selector, or null when the selector isn't a
// registered anchor (e.g. an ad-hoc selector). The engine calls this before
// targeting so it can open the owning Designer section / sidebar first.
export function revealForTarget(selector: string | null | undefined): TourAnchor['reveal'] | null {
    if (!selector) return null;
    const anchor = Object.values(TOUR_ANCHORS).find((a: TourAnchor) => a.selector === selector);
    return anchor ? (anchor.reveal || {}) : null;
}
