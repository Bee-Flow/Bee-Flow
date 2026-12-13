/** Public UI contract inside a code component. Only intent callbacks cross back to app code. */
export const OPERATION_TYPES = `
    export type Tone = 'blue' | 'teal' | 'amber' | 'red' | 'violet' | 'neutral';
    export type Completion = void | boolean | Promise<void | boolean>;
    export interface OperationProps {
        locale?: string;
        labels?: Record<string, string>;
        busy?: boolean;
        partial?: boolean;
        onOpen?: (id: string) => void;
    }
    export interface Resource {
        id: string; name: string; subtitle?: string; capacity?: number | null;
        availability?: Readonly<Record<string, number>>;
    }
    export interface Booking {
        id: string; title: string; date: string; resourceId: string; hours: number | null;
        start?: string; detail?: string; tone?: Tone;
    }
    export interface Slot { resourceId: string; date: string }
    export interface Assignment extends Slot { id: string }
    export interface ResourcePlannerProps extends OperationProps {
        resources: readonly Resource[]; bookings: readonly Booking[];
        startDate?: string; timeZone?: string; days?: 1 | 5 | 7 | 'month';
        onMove?: (change: Assignment) => Completion;
        onCreate?: (slot: Slot) => void;
        onRangeChange?: (from: string, to: string) => void;
    }
    /** ISO calendar dates. Return false on a refused move. Pass refreshed bookings on success. */
    export function ResourcePlanner(props: ResourcePlannerProps): ReactElement;
    export interface EstimateValues {
        quantity: number | null; unitCost: number | null;
        hoursPerUnit?: number | null; hourlyRate?: number | null;
    }
    export interface EstimateLine extends EstimateValues {
        id: string; title: string; group?: string; subgroup?: string; unit?: string;
    }
    export type EstimateChange = EstimateValues & { id: string };
    export interface EstimateSheetProps extends OperationProps {
        lines: readonly EstimateLine[]; currency?: string;
        onChange?: (change: EstimateChange) => Completion;
    }
    /** Prices in major currency units. Pass null for unavailable amounts to withhold totals. */
    export function EstimateSheet(props: EstimateSheetProps): ReactElement;
    export type QueueFilter = 'all' | 'open' | 'late' | 'today' | 'upcoming' | 'done';
    export interface WorkItem {
        id: string; title: string; detail?: string; description?: string; status?: string;
        assignee?: string; due?: string; priority?: string; tone?: Tone; done?: boolean;
    }
    export interface WorkQueueProps extends OperationProps {
        items: readonly WorkItem[]; today?: string; timeZone?: string;
        initialFilter?: QueueFilter; actionLabel?: string; onAction?: (id: string) => Completion;
    }
    export function WorkQueue(props: WorkQueueProps): ReactElement;`;
