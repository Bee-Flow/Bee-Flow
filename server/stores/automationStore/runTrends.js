// @typecheck strict
const { initDB, getAll } = require('./core');
const { buildRunFilterWhere, ORG_SCOPE_JOIN, reportedStatusSql } = require('./runsFilter');

const DAY = 86_400_000;
// Builder tests can make live calls. Their mode alone cannot identify them.
const LIVE = `r.mode = 'live' AND NOT COALESCE(r.is_test, FALSE)
    AND r.trigger_kind NOT IN ('manual_step', 'dry_run')
    AND COALESCE(r.run_profile->>'kind', 'production') = 'production'
    AND (r.run_profile->>'origin') IS DISTINCT FROM 'builder_step'`;

// Start time assigns a journey to a period. Its last leg supplies the outcome.
// Timestamped legs measure processing from admission to completion. Resuming
// a wait may advance the parent's finished_at, so cap that measurement by the
// duration recorded when its worker stopped, after removing admission wait.
// When legacy rows lack timestamps, use their recorded duration.
// Journey elapsed time includes admission waits and gaps between legs.
const JOURNEYS = `
    legs AS (
        SELECT h.automation_id, h.id AS journey, h.period, l.id AS leg,
               ${reportedStatusSql('l')} AS outcome,
               ROW_NUMBER() OVER (PARTITION BY h.id ORDER BY l.started_at DESC NULLS LAST, l.id DESC) AS position,
               CASE WHEN BOOL_AND(l.finished_at IS NOT NULL AND l.started_at IS NOT NULL AND l.finished_at >= l.started_at) OVER journey
                    THEN SUM(LEAST(
                        EXTRACT(EPOCH FROM (l.finished_at - l.started_at)) * 1000,
                        CASE WHEN l.queue_attempt = 0 AND l.duration_ms IS NOT NULL AND l.created_at <= l.started_at
                             THEN GREATEST(0, l.duration_ms - EXTRACT(EPOCH FROM (l.started_at - l.created_at)) * 1000)
                             ELSE l.duration_ms END
                    )) OVER journey
                    WHEN COUNT(l.duration_ms) OVER journey = COUNT(*) OVER journey
                    THEN SUM(l.duration_ms) OVER journey END AS duration_ms,
               CASE WHEN BOOL_AND(l.started_at IS NOT NULL AND l.started_at >= l.created_at) OVER journey
                    THEN SUM(EXTRACT(EPOCH FROM (l.started_at - l.created_at)) * 1000) OVER journey END AS queue_ms,
               CASE WHEN BOOL_AND(l.finished_at IS NOT NULL AND l.created_at IS NOT NULL AND l.finished_at >= l.created_at) OVER journey
                    THEN EXTRACT(EPOCH FROM (MAX(l.finished_at) OVER journey - MIN(l.created_at) OVER journey)) * 1000
                    END AS elapsed_ms
          FROM heads h
          JOIN automation_runs l ON COALESCE(l.root_run_id, l.id) = h.id
               AND l.automation_id = h.automation_id AND l.user_id = h.user_id
        WINDOW journey AS (PARTITION BY h.id)
    ),
    outcomes AS (
        SELECT *, outcome IN ('success', 'partial', 'error') AS completed
          FROM legs WHERE position = 1
    )`;

// One occurrence per failed journey and step. If a retry passed, its earlier
// failure does not count. Keep step ids, never the error message or step data.
const ERRORS = `
    final_attempts AS (
        SELECT DISTINCT ON (s.run_id, s.step_id)
               o.automation_id, o.period, s.step_id, s.status
          FROM outcomes o JOIN automation_run_steps s ON s.run_id = o.leg
         WHERE o.outcome = 'error'
         ORDER BY s.run_id, s.step_id, s.attempts DESC
    ),
    common_failure AS (
        SELECT DISTINCT ON (automation_id, period)
               automation_id, period, step_id, COUNT(*) AS hits
          FROM final_attempts WHERE status = 'error'
         GROUP BY automation_id, period, step_id
         ORDER BY automation_id, period, COUNT(*) DESC, step_id
    )`;

const METRICS = `
    metrics AS (
        SELECT o.automation_id, o.period, jsonb_build_object(
            'total', COUNT(*),
            'completed', COUNT(*) FILTER (WHERE completed),
            'failed', COUNT(*) FILTER (WHERE outcome = 'error'),
            'partial', COUNT(*) FILTER (WHERE outcome = 'partial'),
            'waitingForPeople', COUNT(*) FILTER (WHERE outcome IN ('awaiting_form', 'awaiting_approval', 'awaiting_confirm')),
            'waitingForEvent', COUNT(*) FILTER (WHERE outcome IN ('awaiting_time', 'awaiting_callback')),
            'timed', COUNT(duration_ms) FILTER (WHERE completed),
            'averageMs', ROUND(AVG(duration_ms) FILTER (WHERE completed)),
            'averageElapsedMs', ROUND(AVG(elapsed_ms) FILTER (WHERE completed)),
            'queueP95Ms', ROUND(percentile_disc(0.95) WITHIN GROUP (ORDER BY queue_ms) FILTER (WHERE completed)),
            'failureStepId', f.step_id, 'failureStepCount', COALESCE(f.hits, 0)
        ) AS stats
          FROM outcomes o LEFT JOIN common_failure f USING (automation_id, period)
         GROUP BY o.automation_id, o.period, f.step_id, f.hits
    ),
    periods AS (
        SELECT automation_id, jsonb_object_agg(period, stats) AS stats
          FROM metrics GROUP BY automation_id
    )`;

/**
 * Two equal UTC date ranges and the current queue, including older work still
 * waiting. Every read uses the same visibility predicate as the Studio log.
 * @param {{ user: { userId: string } } | { org: { orgId: string } }} scope
 * @param {{ from: string, through: string, mode: 'live' | 'tests' }} query
 */
async function getRunTrends(scope, { from, through, mode }) {
    await initDB();
    const start = Date.parse(from);
    const end = Date.parse(through) + DAY;
    const previousFrom = new Date(start - (end - start)).toISOString().slice(0, 10);
    const where = buildRunFilterWhere(scope, {}, 4);
    const visible = `JOIN automations a ON a.id = r.automation_id${where.joinUsers ? ORG_SCOPE_JOIN : ''}
         WHERE ${where.clause} AND ${mode === 'live' ? '' : 'NOT'} (${LIVE})`;
    const rows = await getAll(`
        WITH heads AS (
            SELECT r.id, r.user_id, r.automation_id,
                   CASE WHEN r.started_at >= $2 THEN 'current' ELSE 'previous' END AS period
              FROM automation_runs r ${visible}
               AND r.started_at >= $1 AND r.started_at < $3
        ), ${JOURNEYS}, ${ERRORS}, ${METRICS},
        queue AS (
            SELECT r.automation_id, COUNT(*)::int AS queued, MIN(q.created_at) AS oldest
              FROM automation_runs q
              JOIN automation_runs r ON r.id = COALESCE(q.root_run_id, q.id)
                   AND q.automation_id = r.automation_id AND q.user_id = r.user_id
              ${visible} AND q.status = 'queued'
             GROUP BY r.automation_id
        )
        SELECT a.id AS "automationId", a.title, a.kind, p.stats->'current' AS "current",
               p.stats->'previous' AS previous, COALESCE(q.queued, 0) AS queued, q.oldest AS "oldestQueuedAt"
          FROM periods p FULL OUTER JOIN queue q USING (automation_id)
          JOIN automations a ON a.id = COALESCE(p.automation_id, q.automation_id)
         ORDER BY a.title, a.id`,
    [previousFrom + 'T00:00:00Z', new Date(start).toISOString(), new Date(end).toISOString(), ...where.params]);
    return { from, through, previousFrom, mode, asOf: new Date().toISOString(), rows };
}

module.exports = { getRunTrends };
