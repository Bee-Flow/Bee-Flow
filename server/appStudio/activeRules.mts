/** The version survives deactivation, so older approvals and reports cannot become current again. */
export function activeRules(model: unknown) {
    const rules = (model as { businessRules?: { active?: unknown; activeVersion?: unknown } } | null)?.businessRules;
    const active = rules?.active;
    const activeVersion = rules?.activeVersion;
    if (!activeVersion && (!active || (Array.isArray(active) && !active.length))) return null;
    return { active: active ?? [], ...(activeVersion ? { activeVersion } : {}) };
}
