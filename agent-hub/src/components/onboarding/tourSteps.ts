// Step config for the new-user product tour (see OnboardingTour.jsx).
//
// Each step:
//   id             — stable key (React keys + analytics)
//   target         — CSS selector to spotlight. Omit for a centered card.
//   navigateTo     — page key passed to App's navigateToPage() before highlight.
//   placement      — right | left | top | bottom | center (clamped to viewport).
//   optional       — skip the step if the target never appears (vs centered card).
//                    Every spotlight step of the intro tour is optional: a step
//                    whose element this person does not have is left out.
//   requiresStudio — only for users who can reach Studio (not on a phone, not in
//                    simple mode).
//   requiresAgentBuild — only for users who may make agents.
//   requiresFeature / unlessFeature — only where the organisation has (or has
//                    not) this capability; a pair of steps says one thing two ways.
//   ensureSidebarOpen — engine dispatches `beeflow:tour-ensure-sidebar-open`
//                    first so sidebar anchors render (the rail auto-collapses).
//   timeoutMs      — per-step resolve timeout override (lazy panels need longer).
//   requiresAgentCreated — only show if the user actually created an agent.
//
//   INTERACTIVE steps (let the user actually do the thing):
//   interactive    — spotlight hole is click-through; card hides Next and shows
//                    an action hint; keyboard Next/Back disabled so typing works.
//   advanceOn      — auto-advance trigger. Any of:
//                      { input: { minLength } } — user types into `target`
//                      { targetGone: true }     — `target` leaves the DOM after
//                                                 being shown (submit happened)
//                      { event, predicate }     — a window CustomEvent fires
//                    plus optional `timeoutMs` fallback.
//   actionHintKey / actionHintFallback — copy shown in place of Next.
//
//   icon, titleKey/titleFallback, bodyKey/bodyFallback — header + body copy.
//
// Copy avoids the internal term "Direct chat" — to users this is just "chat".

import type { LessonStep, LessonUser } from '../../api/lessons.types';

export const TOUR_STEPS: LessonStep[] = [
    {
        id: 'welcome',
        placement: 'center',
        icon: '👋',
        titleKey: 'tour.welcome.title',
        titleFallback: 'Welcome to Bee Flow',
        bodyKey: 'tour.welcome.body',
        bodyFallback: "Let's take a quick tour of the basics — under a minute. You can skip or replay it anytime.",
    },
    {
        id: 'chat',
        target: '[data-tour="nav-new-chat"]',
        placement: 'right',
        optional: true,
        ensureSidebarOpen: true,
        icon: '💬',
        titleKey: 'tour.chat.title',
        titleFallback: 'Chat with AI',
        bodyKey: 'tour.chat.body',
        bodyFallback: 'Start here. Ask a question, draft an email, or brainstorm — “New Chat” opens a fresh conversation whenever you need one.',
    },
    {
        id: 'agentsEditor',
        target: '[data-tour="nav-studio"]',
        placement: 'right',
        optional: true,
        requiresStudio: true,
        ensureSidebarOpen: true,
        icon: '🛠️',
        titleKey: 'tour.agents_editor.title',
        titleFallback: 'Build your own agents',
        bodyKey: 'tour.agents_editor.body',
        bodyFallback: 'Studio is where you create and fine-tune AI agents for the way your team works.',
    },
    {
        id: 'marketplace',
        target: '[data-tour="nav-agents"]',
        placement: 'right',
        optional: true,
        ensureSidebarOpen: true,
        icon: '✨',
        titleKey: 'tour.marketplace.title',
        titleFallback: 'Discover agents',
        bodyKey: 'tour.marketplace.body',
        bodyFallback: 'Browse ready-made agents your team has shared, then pick one to start chatting right away.',
    },
    {
        id: 'knowledge',
        navigateTo: 'studio/knowledge',
        placement: 'center',
        optional: true,
        requiresStudio: true,
        timeoutMs: 6000,
        icon: '📚',
        titleKey: 'tour.knowledge.title',
        titleFallback: 'Add your knowledge',
        bodyKey: 'tour.knowledge.body',
        bodyFallback: 'Give your agents your own documents and data with a knowledge base — then they can answer using your content.',
    },
    {
        id: 'account',
        target: '[data-tour="account"]',
        placement: 'right',
        optional: true,
        ensureSidebarOpen: true,
        icon: '👤',
        titleKey: 'tour.account.title',
        titleFallback: 'Your account & settings',
        bodyKey: 'tour.account.body',
        bodyFallback: 'Open your account menu here for settings, appearance, and to sign out.',
    },
    {
        id: 'preferences',
        target: '[data-testid="settings-nav-preferences"]',
        navigateTo: 'settings/preferences',
        placement: 'right',
        optional: true,
        timeoutMs: 6000,
        icon: '⚙️',
        titleKey: 'tour.preferences.title',
        titleFallback: 'Make it yours',
        bodyKey: 'tour.preferences.body',
        bodyFallback: 'Tune your defaults — language, model, and more — in Preferences.',
    },

    // ── Interactive: create your first agent (gated to users who can) ──────
    {
        id: 'createIntro',
        placement: 'center',
        requiresStudio: true,
        requiresAgentBuild: true,
        icon: '🤖',
        titleKey: 'tour.create_intro.title',
        titleFallback: 'Create your first agent',
        bodyKey: 'tour.create_intro.body',
        bodyFallback: 'Bee Flow can build a custom agent from a plain-English description. Want to try it now? You can skip and do this later.',
    },
    {
        id: 'createType',
        navigateTo: 'agentWizard',
        target: '[data-tour="agent-wizard-prompt"]',
        placement: 'bottom',
        requiresStudio: true,
        requiresAgentBuild: true,
        optional: true,
        interactive: true,
        timeoutMs: 8000,
        // Advance when the user types, OR when the prompt box leaves the DOM
        // (they clicked a template, which submits immediately).
        advanceOn: { input: { minLength: 4 }, targetGone: true },
        actionHintKey: 'tour.create_type.hint',
        actionHintFallback: '👉 Describe what your agent should do…',
        icon: '✍️',
        titleKey: 'tour.create_type.title',
        titleFallback: 'Describe your agent',
        bodyKey: 'tour.create_type.body',
        bodyFallback: 'Type what you want your agent to do — for example, “An assistant that drafts friendly customer-support replies.”',
    },
    {
        id: 'createSubmit',
        target: '[data-tour="agent-wizard-prompt"]',
        placement: 'bottom',
        requiresStudio: true,
        requiresAgentBuild: true,
        optional: true,
        interactive: true,
        advanceOn: { targetGone: true, timeoutMs: 30000 },
        actionHintKey: 'tour.create_submit.hint',
        actionHintFallback: '👉 Press Enter to create it',
        icon: '🚀',
        titleKey: 'tour.create_submit.title',
        titleFallback: 'Send it',
        bodyKey: 'tour.create_submit.body',
        bodyFallback: 'Press Enter (or the send button) and Bee Flow will build your agent from the description.',
    },
    {
        id: 'createDone',
        placement: 'center',
        requiresStudio: true,
        requiresAgentBuild: true,
        requiresAgentCreated: true,
        icon: '🎉',
        titleKey: 'tour.create_done.title',
        titleFallback: 'Your agent is ready',
        bodyKey: 'tour.create_done.body',
        bodyFallback: "Nice! It's saved as a draft. Refine it in the chat on the left, then publish it to share with your team.",
    },

    {
        id: 'done',
        placement: 'center',
        requiresFeature: 'learning_center',
        icon: '🐝',
        titleKey: 'tour.done.title',
        titleFallback: "You're all set",
        bodyKey: 'more_menu.tour_done',
        bodyFallback: 'That covers the basics, and it counts as your first lesson. Keep going under More → Learning Center: short hands-on courses with badges and certificates.',
    },
    {
        // The same ending for an organisation without the Learning Center: it names no place this person lacks.
        id: 'donePlain',
        placement: 'center',
        unlessFeature: 'learning_center',
        icon: '🐝',
        titleKey: 'tour.done.title',
        titleFallback: "You're all set",
        bodyKey: 'more_menu.tour_done_plain',
        bodyFallback: 'That covers the basics. Ask Bee in a chat whenever you want to know how something works.',
    },
];

// The BUILDER half of the sidebar's Studio rule — a copy of
// studioNav.isStudioBuilder, kept here because this module also loads in the
// node-environment catalogue tests and studioNav pulls in the browser-only
// registry. These steps walk through building agents and skills, so a member
// who has Studio only for a section their role opens (Meeting Notes, say)
// must not be sent there, nor asked to create an agent they cannot create.
// Simple mode has no Studio at all (authedApp/useStudioPage), whatever the role.
function isAdminLike(user: LessonUser | null | undefined): boolean {
    const perms = user?.permissions || [];
    return !!user?.isAdmin || perms.includes('all') || user?.orgRole === 'admin' || user?.orgRole === 'org_admin';
}

function canUseStudio(user: LessonUser | null | undefined): boolean {
    if (user?.simpleMode) return false;
    const perms = user?.permissions || [];
    return isAdminLike(user) || ['create_agents', 'manage_agents', 'manage_skills'].some((p) => perms.includes(p));
}

// The agent builder's own rule (utils/agentRights): create_agents or manage_agents.
function canBuildAgents(user: LessonUser | null | undefined): boolean {
    const perms = user?.permissions || [];
    return isAdminLike(user) || perms.includes('create_agents') || perms.includes('manage_agents');
}

type GatedStep = { requiresStudio?: boolean; requiresAgentBuild?: boolean; requiresFeature?: string; unlessFeature?: string };

// Drops the steps this person's role cannot follow: Studio for someone without
// it, the create-an-agent sequence for someone who may not make agents. Shared
// by the intro tour and every Learning Center lesson (see lessons.js) so
// step-level gating stays in one place.
export function filterStepsForUser<T extends GatedStep>(steps: T[] | null | undefined, user: LessonUser | null | undefined): T[] {
    return (steps || []).filter((s: T) => !(s.requiresStudio && !canUseStudio(user)) && !(s.requiresAgentBuild && !canBuildAgents(user)));
}

/** Where the tour runs: a phone has no Studio; `can` answers the organisation's capabilities (absent: not known yet). */
export interface TourAudience {
    isMobile?: boolean;
    can?: (capability: string) => boolean;
}

// The role filter above, plus what the screen and the organisation decide. An
// unknown capability keeps a `requiresFeature` step and drops its
// `unlessFeature` twin, so exactly one of a pair is shown.
export function filterStepsForAudience<T extends GatedStep>(steps: T[] | null | undefined, user: LessonUser | null | undefined, audience: TourAudience = {}): T[] {
    const { isMobile = false, can } = audience;
    return filterStepsForUser(steps, user).filter((s: T) => {
        if (s.requiresStudio && isMobile) return false;
        if (s.requiresFeature && can && !can(s.requiresFeature)) return false;
        if (s.unlessFeature && (!can || can(s.unlessFeature))) return false;
        return true;
    });
}

// Steps actually shown to this user for the intro tour.
function resolveTourSteps(user: LessonUser | null | undefined): LessonStep[] {
    return filterStepsForUser(TOUR_STEPS, user);
}

// Per-user completion flag (server user-settings blob + local guard).
export const TOUR_SEEN_KEY = 'hasSeenIntroTour';

// Window events.
export const TOUR_START_EVENT = 'beeflow:start-tour';
export const TOUR_ENSURE_SIDEBAR_EVENT = 'beeflow:tour-ensure-sidebar-open';
// Ask the Agent Designer to switch to a given section ('identity'|'tools'|
// 'knowledge'|'behavior') so a spotlight anchor that only renders in that section
// actually exists in the DOM before the engine tries to target it.
export const TOUR_OPEN_DESIGNER_SECTION = 'beeflow:tour-open-designer-section';
