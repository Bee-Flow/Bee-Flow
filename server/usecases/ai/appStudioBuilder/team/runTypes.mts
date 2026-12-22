/**
 * A team run as its parts hand it to each other: what the chat shows of it (the row of an agent,
 * the summary, the snapshot kept with the reply), what the route gives a run and what it gets back.
 * The run itself is ./teamRun.mts.
 */

import type { CodeFiles } from './codeRestore.mts';
import type { DescribeLinked } from './actorView.mts';
import type { AgentKind, TeamPlan } from './teamPlan.mts';
import type { KeptTeamPlan } from './planApproval.mts';
import type { Msg } from './runMsg.mts';
import type { LoopDeps, LoopResult, NotesContext, RunModel, Send } from './agentLoop.mts';
import type { CheckResult } from './checks.mts';
import type { AgentDraft, ApplyCall } from './agentGate.mts';
import type { PartDeps } from '../../../studioApps/saveParts.mts';
import type { RebaseOutcome } from '../../../../appStudio/builderTools/definitionRebase.mts';
import type { AgentTierRule, TeamLimits } from '../../../../appStudio/teamBuildPolicy.mts';

type Obj = Record<string, unknown>;

export type AgentRowState = 'waiting' | 'working' | 'saving' | 'done' | 'failed' | 'stopped' | 'skipped';

/** One agent of the run as the chat shows it. */
export interface AgentRow {
    modelUsage?: import('../studioUsage.mts').ModelUsage;
    id: string;
    kind: AgentKind;
    title: string;
    state: AgentRowState;
    /** What it is doing now (the label of its last step). */
    activity: string | null;
    /** Waiting for capacity during this run. No provider details leave the server. */
    waitingForModel?: boolean;
    steps: number;
    /** The parts of the app its work changed. */
    parts: number;
    /** Why it did not finish, as a sentence by key (./runMsg.mts). */
    error: Msg | null;
    /** The screens the plan gave it, by name. */
    screens: string[];
    /** The agents it waits for, by id. */
    after: string[];
    /** The model tier it works on, by its key in the tier mapping; null when not known yet. */
    tier: string | null;
    /** The tier the coordinator picked for it that could not be used here: it works on the person's tier. */
    tierMissing: string | null;
}

/** Something the run left for the person, as a sentence by key (./runMsg.mts). */
export type LeftItem = Msg;

export interface TeamSummary {
    runId: string;
    /** The agents that were given a part (the coordinator not counted). */
    agents: number;
    finished: number;
    failed: number;
    stopped: 'person' | 'budget' | null;
    checks: CheckResult[];
    /** Rounds in which failures went back to their agents. */
    rounds: number;
    waitsForOwner: number;
    left: LeftItem[];
    tokens: number;
    finalized: boolean;
}

/** The run as the chat keeps it with the reply, so a reload shows it again. */
export interface TeamSnapshot {
    modelUsage?: import('../studioUsage.mts').ModelUsage;
    runId: string;
    plan: string | null;
    agents: AgentRow[];
    checks: CheckResult[];
    result: TeamSummary | null;
    /** The id of the plan when it waits for the person's start; null once it runs, and for a run without a waiting plan. */
    awaiting: string | null;
    /** The tier named for the agents that could not be used here: they work on the person's tier instead. */
    agentTierMissing: string | null;
}

export interface TeamDeps extends LoopDeps {
    partDeps?(): PartDeps;
    /** The builder's dispatcher (appStudio/builderTools applyToolCall). */
    apply?: ApplyCall;
    /** An agent's logged calls applied again on a newer definition (appStudio/builderTools turnRebase). */
    replay?(draft: AgentDraft, newerDef: Obj): Promise<RebaseOutcome>;
    /** The price of this many tokens on a model, in the currency it is priced in. */
    costOf?(modelId: string, inputTokens: number, outputTokens: number): number;
    logUsage?(entry: Obj): Promise<unknown>;
    /** The look of a new app, for the coordinator's first turn (routes/ai/appStudioBuilder/designBrief.mts). */
    designNotes?(ctx: NotesContext): Promise<string[]>;
    codeOn?(orgId: string | null): Promise<boolean>;
    /** The plan was accepted and nothing is built yet: the owner's restore point. */
    beforePlan?(definition: unknown): Promise<void>;
    /** The data model of the app as it is stored (stores/studioAppDataStore by default). */
    dataModel?(appId: string): Promise<unknown>;
    /** The files of the app's code (stores/studioAppCode by default). */
    codeFiles?(): CodeFiles;
    /** The linked tables of a model as one person may see them (appStudio/linkedTables.js by default). */
    describeLinked?: DescribeLinked;
}

export interface TeamRunInput {
    runId?: string;
    appId: string;
    orgId: string | null;
    /** The person who started the run, and how they build this app. */
    actorId: string;
    role: 'owner' | 'builder';
    sessionId: string;
    request: string;
    locale: string | null;
    /** Server-whitelisted editor selection; passed only to the initial coordinator loop. */
    editorContext?: Record<string, unknown> | null;
    model: RunModel;
    limits: TeamLimits;
    /** The model the agents work on; absent: the person's own (`model`), which the coordinator always keeps. */
    agentModel?: RunModel | null;
    /** The tier named for the agents when it could not be used here, for the run's card. */
    agentTierMissing?: string | null;
    /**
     * Who decides the tier of each agent (appStudio/teamBuildPolicy.mts teamAgentTierRule), and the
     * model of a tier the coordinator picked: null when the person may not use it or it has no model
     * here (the agent then works on the person's tier). Absent: every agent works on `agentModel`.
     */
    agentTiers?: { rule: AgentTierRule; resolve(tier: string): Promise<RunModel | null> } | null;
    /** The coordinator's plan waits for the person's start: the request that made it writes nothing. */
    approval?: boolean;
    /**
     * The coordinator may ask before it plans (the work modes that ask first): how many questions its
     * mode allows, what it asked last turn (the person's message may be the answer), and whether its
     * one round of questions is spent.
     */
    ask?: { mode: 'describe' | 'plan'; prior: unknown; closed: boolean } | null;
    /** A plan of this person that waits for their start: a new plan replaces it and counts as a change of it. */
    waitingPlan?: KeptTeamPlan | null;
    /** The plan the person approved: this request runs it as it was kept, without planning. */
    startPlan?: KeptTeamPlan | null;
    /** The saved conversation the coordinator continues. */
    priorSnapshot?: unknown;
    send: Send;
    /** The stream of the run: once it has ended, or its connection is gone, the run stops. */
    res: { writableEnded?: boolean; destroyed?: boolean };
    abort: AbortController;
    /**
     * Whether this run still holds the app (stores/studioApp/teamRunLease.mts heartbeat). Asked
     * before every landing and before the checks: a run that lost the app to another run writes nothing more.
     */
    holdsLease?(): Promise<boolean>;
    deps: TeamDeps;
}

export interface TeamRunResult {
    /** The coordinator's own turn: its words, its steps and the history it continues. */
    coordinator: LoopResult;
    snapshot: TeamSnapshot;
    summary: TeamSummary | null;
    finalized: boolean;
    /** The coordinator itself failed: the run ended without a result. */
    failed: Msg | null;
    /** The app as it is stored at the end, in a draft of the person. */
    finalDraft: AgentDraft | null;
    /** Something of this request was saved to the app. */
    changed: boolean;
    /** The questions the coordinator asked before planning: the request ended at their card. */
    questions: unknown[] | null;
    /** The plan this request made, when it waits for the person's start; null otherwise. */
    waitingPlan: { planId: string; plan: TeamPlan; replans: number } | null;
}
