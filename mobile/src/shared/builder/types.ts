/**
 * The shapes the assistant's review pieces read, whichever builder they sit
 * in (the automations builder today, App Studio's later): a plan to approve,
 * the model's questions, and a proposal laid out as rows. Each builder reads
 * its own stream into these (flow-editor/api/builderReview.ts for
 * automations); nothing here knows what is being built.
 */

/** A table a plan says it will create, or an existing one it uses. */
export interface PlanTable {
    id: string | null;
    key: string | null;
    name: string;
    /** Column name and type, for a table to create. */
    fields: { name: string; type: string }[];
}

/** Where a plan is: under review, being built, paused for an answer or a step, or done. */
export type PlanStatus = 'review' | 'building' | 'paused' | 'built';

/** The plan the assistant wrote (the server's writePlan, workMode.js). */
export interface BuilderPlan {
    id: string;
    version: number | null;
    title: string;
    goal: string;
    steps: string[];
    assumptions: string[];
    prerequisites: string[];
    tests: string[];
    datatables: PlanTable[];
    useDatatables: PlanTable[];
    /** Null for a status this client does not know. */
    status: PlanStatus | null;
    pauseAfterStep: boolean;
}

/** One question of the card; the first option is the model's recommendation. */
export interface BuilderQuestion {
    id: string;
    prompt: string;
    options: string[];
    /** Up to three words from the model, shown beside the progress. */
    header: string | null;
}

/** One answer, as the chat lists it. */
export interface QuestionAnswer {
    prompt: string;
    answer: string;
    /** The model's own recommendation (the first option) was kept. Display only. */
    suggested?: boolean;
}

/** One field a proposal changes: what it was and what it becomes, in words. */
export interface ProposalFieldRow {
    /** Stable id; the set of unticked keys goes back to the builder on Apply. */
    key: string;
    name: string;
    before: string;
    after: string;
}

/** One change of a proposal: added (+), removed (−) or changed (~). */
export interface ProposalRow {
    key: string;
    kind: 'added' | 'removed' | 'changed';
    title: string;
    /** Where it is and what happened ("Flowlet · New step"). */
    detail: string;
    /** One more line, e.g. the table a step writes to. */
    note: string | null;
    fields: ProposalFieldRow[];
}

/** A table the proposal creates on Apply. */
export interface ProposalNewTable {
    key: string;
    name: string;
    scope: 'org' | 'personal' | null;
    columns: string[];
    /** No step uses it yet. */
    unused: boolean;
}

/** An existing table the proposal's steps use. */
export interface ProposalUsedTable {
    key: string;
    name: string;
    newlyBound: boolean;
}

export interface ProposalView {
    rows: ProposalRow[];
    newTables: ProposalNewTable[];
    usedTables: ProposalUsedTable[];
}
