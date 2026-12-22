import { useMemo } from 'react';

import type { RawDestination, RawOrigin } from './egressMap/mapModel';
import { sumByAction, type ByActionRow } from './outcomes';
import { shieldCallCounts } from './shieldCallCounts';
import useShieldActivity from './useShieldActivity';

/** The window every consumer names in its copy ("in the last 30 days"). */
export const EVIDENCE_DAYS = 30;

export interface ShieldEvidence {
    days: number;
    window?: { start?: string | null; end?: string | null };
    counts?: ReturnType<typeof shieldCallCounts>;
    map?: {
        origin?: RawOrigin | null;
        destinations?: RawDestination[];
        geo_db?: { available?: boolean | null } | null;
        attribution?: { text?: string | null } | null;
    };
    /** Shield events where personal data was replaced by placeholders or removed. */
    replaced: number;
    /** Shield events where the message, search or tool call was stopped. */
    stopped: number;
    /** Shield events where personal data was found and the check allowed continuation. */
    passed: number;
    /** Calls where personal data was detected (`pii_events`). */
    toolPii: number;
    /** …of which to a server outside Europe (`pii_non_eu_count`). */
    piiNonEuCount: number;
    /** All calls to outside services, and where they went. */
    totalCalls: number;
    /**
     * Calls whose content was checked for personal data (`health.scan_levels`
     * full + basic). With none, `toolPii` 0 means "not looked", never "none".
     */
    scannedCalls: number;
    local: number;
    eu: number;
    outside: number;
    viaNetwork: number;
    unknown: number;
    /** Canonical category id → calls where it was detected. */
    toolKinds: Record<string, number>;
    /** The three categories detected in tool calls most often, most first. */
    topToolKinds: string[];
}

interface Overview {
    summary?: Record<string, unknown>;
    window?: ShieldEvidence['window'];
    map?: ShieldEvidence['map'];
    by_action?: ByActionRow[];
    pii_categories?: Array<{ category?: string; pii_category?: string; count?: number | string }>;
    health?: { scan_levels?: { full?: unknown; basic?: unknown; none?: unknown } | null } | null;
}

const num = (v: unknown): number => Number(v) || 0;

/** Pure: the two overview responses → the figures above. */
export function deriveEvidence(guard: Overview | null | undefined, integ: Overview | null | undefined): ShieldEvidence {
    const g = guard || {};
    const i = integ || {};
    const s = i.summary || {};
    const acted = sumByAction(g.by_action);
    const toolKinds: Record<string, number> = {};
    for (const row of i.pii_categories || []) {
        const id = String(row.category || row.pii_category || '').trim();
        if (!id) continue;
        toolKinds[id] = (toolKinds[id] || 0) + num(row.count);
    }
    const topToolKinds = Object.entries(toolKinds)
        .sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]))
        .slice(0, 3)
        .map(([id]) => id);
    return {
        days: EVIDENCE_DAYS,
        window: i.window,
        counts: shieldCallCounts(s),
        map: i.map,
        ...acted,
        toolPii: num(s.pii_events),
        piiNonEuCount: num(s.pii_non_eu_count),
        totalCalls: num(s.total_calls),
        scannedCalls: num(i.health?.scan_levels?.full) + num(i.health?.scan_levels?.basic),
        local: num(s.local_count),
        eu: num(s.eu_count),
        outside: num(s.non_eu_count),
        viaNetwork: num(s.via_network_count),
        unknown: num(s.unknown_count),
        toolKinds,
        topToolKinds,
    };
}

const RANGE = { days: EVIDENCE_DAYS };

/**
 * @param orgId    The organisation to read (a platform admin's choice); null = the caller's own.
 * @param enabled  The mount offers the activity pane AND the plan has the
 *   monitoring licence. Unavailable data must not look like zero findings.
 */
export default function useShieldEvidence({ enabled, orgId = null }: { enabled: boolean; orgId?: string | null }) {
    const { loaded, error, guard, integ } = useShieldActivity({
        enabled,
        rangeParams: RANGE,
        detail: false,
        poll: false,
        orgId,
    });
    const evidence = useMemo(() => {
        if (!enabled || !loaded || error) return null;
        return deriveEvidence(guard, integ);
    }, [enabled, loaded, error, guard, integ]);
    return { evidence, failed: !!error };
}
