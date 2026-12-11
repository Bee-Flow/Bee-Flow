/**
 * turnTier.mts: the chat tier of a conversation's turns, read back from
 * ai_usage_log (the `model_tier` and `tier_source` columns, see schema.js).
 *
 *   - getLastTurnTier: the tier, model, end time and prompt size of the last
 *     turn of a conversation, for the sticky `auto` policy
 *     (core/llm/tierStickiness.mts). Read by conversation AND user, so an id
 *     that belongs to someone else reads as "no earlier turn".
 *   - getAutoTierSwitchStats: what changing model inside `auto` conversations
 *     cost: how many conversations switched, how often, the cache hit rate with
 *     and without switches, and the cache writes paid on the switching turns.
 *
 * Only turn rows carry a tier; side calls (titles, memory, tools) do not, so
 * they never count as an earlier turn or as a switch.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const { getOne } = nodeRequire('../../db') as {
    getOne: (sql: string, params?: unknown[]) => Promise<Record<string, unknown> | null | undefined>,
};
const { initDB } = nodeRequire('./schema') as { initDB: () => Promise<void> };
const { buildFilters } = nodeRequire('./filters') as {
    buildFilters: (filters: unknown, startIdx?: number, excludeToolRows?: boolean) => { where: string, params: unknown[] },
};

export interface LastTurnTier {
    tier: string;
    model: string | null;
    /** When the turn was logged (epoch ms). */
    at: number;
    /** The prompt the turn sent, the cached part included. */
    prefixTokens: number;
}

/**
 * The rows of an Investigate run's planner, researchers and gap check (usecases/ai/directChat/research/researchUsage.mts)
 * carry the tier of the call, not of the turn: neither read counts them. The turn's own row does.
 */
const RESEARCH_SOURCE = 'research';

const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** The whole prompt of a row: OpenAI and Gemini count the cached part in prompt_tokens, Anthropic does not. */
const INPUT_SQL = `CASE WHEN (usage_raw->'usage'->>'prompt_includes_cache') = 'true'
    THEN prompt_tokens + cache_creation_tokens
    ELSE prompt_tokens + cached_tokens + cache_creation_tokens END`;

export async function getLastTurnTier({ conversationId, userId }: { conversationId: string, userId: string }): Promise<LastTurnTier | null> {
    if (!conversationId || !userId) return null;
    await initDB();
    const row = await getOne(`
        SELECT model_tier, model, timestamp, ${INPUT_SQL} AS input_tokens
        FROM ai_usage_log
        WHERE conversation_id = $1 AND user_id = $2 AND model_tier IS NOT NULL AND source <> '${RESEARCH_SOURCE}'
        ORDER BY timestamp DESC, id DESC
        LIMIT 1
    `, [conversationId, userId]);
    if (!row || typeof row.model_tier !== 'string') return null;
    const at = new Date(row.timestamp as string | Date).getTime();
    return {
        tier: row.model_tier,
        model: typeof row.model === 'string' ? row.model : null,
        at: Number.isFinite(at) ? at : 0,
        prefixTokens: num(row.input_tokens),
    };
}

export interface AutoTierSwitchStats {
    auto_conversations: number;
    switching_conversations: number;
    switches: number;
    hit_rate_with_switches: number | null;
    hit_rate_without_switches: number | null;
    switch_cache_write_tokens: number;
    /** In the ledger currency of the rows (the plan's; one currency per organisation). */
    switch_cache_write_cost: number;
}

/** The switch report over the usual usage filters (date window, organisation, user). */
export async function getAutoTierSwitchStats(filters: Record<string, unknown> = {}): Promise<AutoTierSwitchStats> {
    await initDB();
    const { where, params } = buildFilters(filters, 1, true);
    const scope = `${where ? `${where} AND` : 'WHERE'} conversation_id IS NOT NULL AND model_tier IS NOT NULL AND source <> '${RESEARCH_SOURCE}'`;
    const row = await getOne(`
        WITH t AS (
            SELECT conversation_id, model, tier_source, cached_tokens, cache_creation_tokens,
                   ${INPUT_SQL} AS input_tokens,
                   cache_creation_tokens * COALESCE(price_cache_write, 0) / 1000000.0 * COALESCE(fx_rate, 1) AS write_cost,
                   LAG(model) OVER (PARTITION BY conversation_id ORDER BY timestamp, id) AS prev_model
            FROM ai_usage_log ${scope}
        ), c AS (
            SELECT conversation_id,
                   BOOL_OR(tier_source = 'auto') AS auto,
                   COUNT(*) FILTER (WHERE prev_model IS NOT NULL AND prev_model <> model) AS switches,
                   SUM(cached_tokens) AS cached,
                   SUM(input_tokens) AS input,
                   COALESCE(SUM(cache_creation_tokens) FILTER (WHERE prev_model IS NOT NULL AND prev_model <> model), 0) AS switch_write_tokens,
                   COALESCE(SUM(write_cost) FILTER (WHERE prev_model IS NOT NULL AND prev_model <> model), 0) AS switch_write_cost
            FROM t GROUP BY conversation_id
        )
        SELECT
            COUNT(*) AS auto_conversations,
            COUNT(*) FILTER (WHERE switches > 0) AS switching_conversations,
            COALESCE(SUM(switches), 0) AS switches,
            ROUND(SUM(cached) FILTER (WHERE switches > 0)::numeric / NULLIF(SUM(input) FILTER (WHERE switches > 0), 0)::numeric, 4) AS hit_rate_with_switches,
            ROUND(SUM(cached) FILTER (WHERE switches = 0)::numeric / NULLIF(SUM(input) FILTER (WHERE switches = 0), 0)::numeric, 4) AS hit_rate_without_switches,
            COALESCE(SUM(switch_write_tokens), 0) AS switch_cache_write_tokens,
            COALESCE(SUM(switch_write_cost), 0) AS switch_cache_write_cost
        FROM c WHERE auto
    `, params);
    const rate = (v: unknown): number | null => (v === null || v === undefined ? null : num(v));
    return {
        auto_conversations: num(row?.auto_conversations),
        switching_conversations: num(row?.switching_conversations),
        switches: num(row?.switches),
        hit_rate_with_switches: rate(row?.hit_rate_with_switches),
        hit_rate_without_switches: rate(row?.hit_rate_without_switches),
        switch_cache_write_tokens: num(row?.switch_cache_write_tokens),
        switch_cache_write_cost: num(row?.switch_cache_write_cost),
    };
}
