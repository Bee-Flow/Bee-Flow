import type { PlanJob } from './coworkPlan.types';
import type { WhenPresetId } from './coworkWhenTypes';

export type { RepeatOption, WhenPreset, WhenPresetId } from './coworkWhenTypes';


/** The composer's chosen moment: a preset, plus the date and time for `custom`. */
export interface WhenState {
    presetId: WhenPresetId;
    date: string;
    time: string;
}

/** Mail apps an agent can be started by: `gmail` (Gmail) and `msgraph` (Outlook). */
export type MailProvider = 'gmail' | 'msgraph';

/** The optional narrowing of a "new email" trigger; the same shape the automation app-event trigger uses. */
export interface MailTriggerFilter {
    from?: string;
    subjectContains?: string;
    labelIds?: string[];
    hasAttachment?: boolean;
    excludeFromSelf?: boolean;
    /** Outlook only: 'me' or absent = the own inbox, otherwise a shared mailbox address. */
    mailbox?: string;
    /** Outlook only: start on a mail a person gives this category (instead of every new mail). */
    category?: string;
    /** Outlook only: start on a mail a person moves into this folder. */
    folder?: string;
}

/** What starts a cowork item that is not on a clock: a new email. */
export interface MailTrigger {
    provider: MailProvider;
    event: 'mail.new';
    filter?: MailTriggerFilter;
}

/**
 * Why an assignment is off: its owner paused it, its one run is over, it waits for its owner's first look ('review', put
 * on by approving its steps) or also for a time ('choose_time', put on by choosing one), its budget is used up, or an app
 * needs a sign-in.
 */
type CoworkInactiveReason = 'owner' | 'ended' | 'review' | 'choose_time' | 'budget' | 'sign_in';

/** One cowork item (a schedule row) as GET /api/cowork returns it. */
export interface CoworkItem {
    id: string;
    timezone?: string | null;
    /** What it may spend on AI in a month, in euros; null: no limit (server/core/cowork/runBudget.mts). */
    monthlyBudget?: number | null;
    title: string;
    prompt: string;
    isActive?: boolean;
    repeatInterval?: string | null;
    timeOfDay?: string | null;
    daysOfWeek?: string[] | null;
    nextRunAt?: string | null;
    lastRunAt?: string | null;
    lastStatus?: string | null;
    runCount: number;
    currentRunStartedAt?: string | null;
    /** It is on the go (ask `isRunning` of ./coworkState, which also reads an older server). */
    running?: boolean;
    /** Why it is off; null while it is on. */
    inactiveReason?: CoworkInactiveReason | null;
    /** The last making of its steps; null or absent when there was none. */
    planJob?: PlanJob | null;
    agentId?: string | null;
    modelTier?: string | null;
    enabledApps?: string[] | null;
    triggerKind?: 'schedule' | 'app_event';
    trigger?: MailTrigger | null;
    /** Runs that asked for review and wait for the owner (absent from an older server: read as 0). */
    openReviewCount?: number;
    /** The automation its plan is made from; null without a plan. Its approvals are found by it. */
    planAutomationId?: string | null;
    /** The approved steps a run follows; null while none is approved. */
    planId?: string | null;
    /** What its owner chose on the confirmation, and where its set-up stands; null or absent for a task nobody set up that way. */
    setup?: CoworkSetup | null;
    /** An explicit approval level, including one chosen after the assignment was made. */
    independence?: import('./coworkIndependence').Independence | null;
}

/** Why Cowork could not set up a task's steps, as a class (server stores/coworkSetup.mts). */
export type CoworkSetupCause = 'no_model' | 'not_available' | 'timeout' | 'unclear' | 'budget' | 'left' | 'stopped' | 'interrupted' | 'failed';

/** A task's set-up (server stores/coworkSetup.mts). */
export interface CoworkSetup {
    /** 'wanted': it waits for its steps. 'failed': setting them up did not work. 'ai': the AI works it out every run. */
    steps: 'wanted' | 'failed' | 'ai' | null;
    cause: CoworkSetupCause | null;
    since: string | null;
    sendsTo: { me: boolean; others: string[] } | null;
    askFirst: boolean | null;
    /** "Let the AI work it out every run" can be undone. */
    canUndo: boolean;
}

/** What the confirmation sends with a new task: fixed steps or not, who it sends to ("me" and addresses), and "show me first". */
interface CoworkSetupChoice {
    steps?: boolean;
    sendsTo?: string[];
    askFirst?: boolean;
}

/** How the owner handled a run that asked for review. */
type CoworkReviewResolution = 'answered' | 'done_myself' | 'not_needed';

/** What the agent asked for (cowork_request_review), and how its owner handled it. */
interface CoworkRunReview {
    reason: string;
    question: string | null;
    summary: string | null;
    resolution: CoworkReviewResolution | null;
    resolvedBy: string | null;
    resolvedAt: string | null;
}

/** One tool a run called: its name and app, and how its calls ended (a refusal with its reason codes). */
export interface CoworkRunTool {
    name: string;
    app: string | null;
    ok: number;
    failed: number;
    refused: number;
    reasons: string[];
    /** What a person calls it ("Outlook: create draft"); null or absent when nobody named it (server usecases/coworkRunWords.mts). */
    label?: string | null;
    /** What it does to the world; absent from an older server. */
    effect?: 'reads' | 'writes' | 'sends';
    /** One of Cowork's own tools (asking for a review, giving its verdict): no step of the work. */
    internal?: boolean;
}

/** What one run did, in names and counts only. */
interface CoworkRunActivity {
    tools: CoworkRunTool[];
    skills: Array<{ id: string; name: string; how: 'static' | 'activated' }>;
    toolCalls: number;
    /** The run read text written outside the workspace; from then on it sent nothing to other people. */
    readOutsideText?: boolean;
}

/** One execution of a cowork item. */
export interface CoworkRun {
    id: string;
    status: string;
    startedAt: string;
    durationMs?: number | null;
    /** The raw reason a run stopped; shown only under "Technical details". */
    error?: string | null;
    /** What happened, in the reader's own words (server usecases/coworkRunWords.mts); null or absent when the server has none. */
    plain?: string | null;
    result?: string | null;
    producedOutput?: boolean | null;
    triggerKind?: string;
    /** The conversation the run wrote into (an agent run). */
    conversationId?: string | null;
    /** A follow-up after an answered review: the run it continues. */
    parentRunId?: string | null;
    followupDepth?: number;
    /** The subject of the e-mail that started a mail run. */
    mailSubject?: string | null;
    review?: CoworkRunReview | null;
    /** Null for a run from before this was kept. */
    activity?: CoworkRunActivity | null;
    /** What the run cost in AI; null when it made no priced call or the cost could not be read. */
    cost?: CoworkCost | null;
    /** The approved plan this run followed; null or absent for a prompt or agent run. */
    planId?: string | null;
    /** Where a plan run failed: the step, its error class and the step it reads (ids and a code; server core/cowork/runOutcome.mts). */
    failure?: CoworkRunFailure;
    /** How it really ended, as a code ('done', 'nothing_to_do', 'incomplete', 'step_failed', 'stopped', 'rejected', 'budget', ...). */
    outcome?: { kind: string; stepId: string | null; sourceStepId: string | null } | null;
}

/** The step a plan run failed at, in ids and a code. */
export interface CoworkRunFailure {
    stepId: string;
    errorClass: string | null;
    /** The step whose output it reads; null for the start of the run or none. */
    sourceStepId: string | null;
}

/** How the owner handles a run that waits for review, or puts a failed one aside ('dismiss'). */
export type CoworkReviewAction = 'answer' | 'done_myself' | 'not_needed' | 'dismiss';

/** An AI cost: per currency, and how many model calls it was. */
interface CoworkCost {
    byCurrency: Record<string, number>;
    calls: number;
}

export interface CoworkStatsData {
    total: number;
    success: number;
    failed: number;
    avgDurationMs: number | null;
    runCount: number;
    createdAt: string | null;
    /** This item's AI cost this calendar month; null when it could not be read. */
    costThisMonth?: CoworkCost | null;
}

/** An agent the work can be handed to. */
export interface CoworkAgent {
    id: string;
    name?: string;
    description?: string;
}

/** What POST /api/cowork/compose answers; every field may be missing. */
export interface CoworkSpec {
    /** False: the sentence could not be read (no AI, or it failed), so nothing in here was understood from it. */
    composed?: boolean;
    timeIsSuggested?: boolean;
    firstRunDate?: string;
    oneOff?: 'now' | 'scheduled';
    delivery?: { quote: string; to: string[] };
    clarification?: { question: string; options: string[] };
    missingTarget?: 'folder' | 'table' | 'recipient';
    title?: string;
    prompt?: string;
    repeatInterval?: string;
    agentId?: string;
    /** Why the composer picked that agent (the brief named it); a server sentence, kept for the record. */
    agentReason?: string | null;
    /** The name of the agent the composer picked. */
    agentName?: string;
    /** The agents this person may run, offered under "Change" on the confirm card. */
    agentChoices?: Array<{ id: string; name: string }>;
    daysOfWeek?: string[];
    timeOfDay?: string;
    /** The brief asks for the work each time a new e-mail arrives. */
    startsOn?: 'new_mail';
    /** Set here, not by the server: why that start could not be offered (components/cowork/coworkMailStart.ts). */
    /** Local to the review. Only the chosen provider is part of the trigger sent on creation. */
    mailProviders?: MailProvider[];
    mailStartGap?: 'no_mail_app' | 'no_runner';
}

/** The body buildCoworkPayload produces for POST /api/cowork. */
export interface CoworkPayload {
    title: string;
    prompt: string;
    nextRunAt: string;
    repeatInterval: string | null;
    modelTier: string;
    timezone: string;
    daysOfWeek?: string[];
    timeOfDay?: string;
    agentId?: string;
    enabledApps?: string[];
    startNow?: true;
    setup?: CoworkSetupChoice;
}

/**
 * The POST /api/cowork body of a task that starts on a new email: no clock, so no `nextRunAt`. It runs as an agent,
 * or (no `agentId`) as its own fixed steps once they are approved, which `setup.steps` asks for.
 */
export interface CoworkTriggerPayload {
    title: string;
    prompt: string;
    repeatInterval: null;
    modelTier: string;
    timezone: string;
    agentId?: string;
    setup?: CoworkSetupChoice;
    triggerKind: 'app_event';
    trigger: MailTrigger;
    enabledApps?: string[];
    startNow?: undefined;
}

/** The body the edit form sends to PUT /api/cowork/:id. */
export interface CoworkUpdate {
    title: string;
    prompt: string;
    /** The clock fields are left out for a mail-trigger item. */
    repeatInterval?: string | null;
    daysOfWeek?: string[] | null;
    nextRunAt?: string | null | undefined;
    timeOfDay?: string | null;
    agentId: string | null;
    enabledApps: string[] | null;
    triggerKind?: 'app_event';
    trigger?: MailTrigger;
    /** Euros a month on AI; null: no limit. */
    monthlyBudget?: number | null;
}

/** The signed-in user as the Cowork page reads it: simple mode, and who administers what (utils/adminAccess.ts). */
export type CoworkViewer = {
    simpleMode?: boolean;
    id?: string;
    isAdmin?: boolean | null;
    role?: string | null;
    orgRole?: string | null;
    organizationId?: string | null;
    isHomeOrgAdmin?: boolean;
};

/** The props of the Cowork page. */
export interface CoworkPageProps {
    user?: CoworkViewer | null;
    isMobile?: boolean;
    initialCoworkId?: string | null;
    onNavigate?: (path: string) => void;
}
