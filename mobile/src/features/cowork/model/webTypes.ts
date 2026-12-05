/**
 * The names the web's modules use for what the phone declares under other names, so the generated copies in
 * ../mirror read the phone's own types (their imports of the web's api/ type files are rewritten to this file).
 */

import type { PlanTried } from './planTypes';
import type { CoworkRun as PhoneRun } from './types';

export type { CoworkSchedule as CoworkItem } from './types';
export type { CoworkPlanJob as PlanJob } from './types';
export type { CoworkPayload } from './schedule';

/** A run as the web reads it: the phone's own, with the status the server always sends (runs.ts fills a missing one). */
export type CoworkRun = Omit<PhoneRun, 'status'> & { status: string };
export type { PlanEffect, PlanPermissions, PlanState, PlanStepKind, PlanTried, PlanTrySummary, PlanWiringNote } from './planTypes';

export type WhenPresetId = 'now' | 'in_1h' | 'tonight' | 'tomorrow' | 'next_week' | 'custom';

export type WhenPreset = {
    id: WhenPresetId;
    labelKey: string;
    label: string;
} & ({ hintKey: string; hint: string } | { hintKey?: undefined; hint: string | null });

export interface RepeatOption {
    value: string;
    labelKey: string;
    label: string;
}

/** The step a plan run failed at, in ids and a code. */
export interface CoworkRunFailure {
    stepId: string;
    errorClass: string | null;
    sourceStepId: string | null;
}

/** How a fix of a plan's wiring went, as far as its sentence reads. */
export interface PlanWiringFix {
    tried: PlanTried['status'] | null;
}
