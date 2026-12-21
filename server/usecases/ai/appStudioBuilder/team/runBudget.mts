/**
 * What a team run has used so far, against its ceilings: the tokens every agent read and wrote,
 * and what that costs. The run asks after every model round (`over()`); once a ceiling is
 * reached no agent starts another round, and the agents that were still building do not land.
 *
 *   const budget = new RunBudget({ maxTokens, maxCostCents }, (modelId, input, output) => costOf(modelId, input, output));
 *   budget.note('build_orders#1', usageTotals, modelId);   // the running totals of one agent loop, and its model
 *   budget.over();                                  // 'tokens' | 'cost' | null
 *
 * 0 as a ceiling means no limit. The cost is an estimate from the price list (core/llm/modelCosts),
 * per loop at the price of the model that loop ran on (the agents may work on another tier than
 * the coordinator), in the currency the model is priced in; the usage rows the run logs are what
 * is billed.
 */

import { addUsage } from '../studioUsage.mts';
import type { ModelUsage } from '../studioUsage.mts';

export interface BudgetLimits {
    maxTokens: number;
    maxCostCents: number;
}

export interface LoopTotals {
    inputTokens?: number;
    outputTokens?: number;
    modelUsage?: ModelUsage;
    estimatedCost?: number;
}

interface Spending {
    input: number;
    output: number;
    modelId: string;
    agentId?: string;
    usage?: ModelUsage;
    price?: number;
}

export type CostOf = (modelId: string, inputTokens: number, outputTokens: number) => number;

export class RunBudget {
    private readonly loops = new Map<string, Spending>();
    private readonly limits: BudgetLimits;
    private readonly costOf: CostOf;

    constructor(limits: BudgetLimits, costOf: CostOf = () => 0) {
        this.limits = limits;
        this.costOf = costOf;
    }

    /** The running totals of one agent loop (the same object the loop adds every round to). */
    note(loopKey: string, totals: LoopTotals, modelId = '', agentId?: string): void {
        const usage = totals.modelUsage;
        this.loops.set(loopKey, {
            input: Number(usage?.inputTokens ?? totals.inputTokens) || 0,
            output: Number(usage?.outputTokens ?? totals.outputTokens) || 0,
            modelId, agentId, usage, price: totals.estimatedCost,
        });
    }

    /** Replacing each loop's running total avoids double counting earlier rounds. */
    measurements(agentId?: string): ModelUsage | undefined {
        let total: ModelUsage | undefined;
        for (const loop of this.loops.values()) {
            if (loop.usage && (!agentId || agentId === loop.agentId)) total = addUsage(total, loop.usage);
        }
        return total;
    }

    used(): { inputTokens: number; outputTokens: number; tokens: number; costCents: number } {
        let input = 0;
        let output = 0;
        let cost = 0;
        for (const t of this.loops.values()) {
            input += t.input;
            output += t.output;
            cost += this.priceOf(t);
        }
        return { inputTokens: input, outputTokens: output, tokens: input + output, costCents: Math.round(cost * 100 * 100) / 100 };
    }

    /** The price of one loop; a model without a price has no cost to stop on. */
    private priceOf(loop: Spending): number {
        if (typeof loop.price === 'number' && Number.isFinite(loop.price) && loop.price >= 0) return loop.price;
        try { return Number(this.costOf(loop.modelId, loop.input, loop.output)) || 0; } catch { return 0; }
    }

    /** Which ceiling the run has reached, or null while it is within both. */
    over(): 'tokens' | 'cost' | null {
        const used = this.used();
        if (this.limits.maxTokens > 0 && used.tokens >= this.limits.maxTokens) return 'tokens';
        if (this.limits.maxCostCents > 0 && used.costCents >= this.limits.maxCostCents) return 'cost';
        return null;
    }
}
