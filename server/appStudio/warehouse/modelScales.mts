/**
 * The fixed decimals of a model table's number fields (`number: { scale }`), named in a records
 * answer (appStudio/dataReadRunner.js) so a grid or a chart on the web writes 5.00 as 5.00. Present
 * only when a field has one; a client that does not know the key (the phone) reads past it. Pure.
 */

type FieldLike = { key?: unknown; type?: unknown; number?: { scale?: unknown } | null };

export function scalesOf(tableMeta: unknown): { scales?: Record<string, number> } {
    const raw = tableMeta && typeof tableMeta === 'object' ? (tableMeta as { fields?: unknown }).fields : null;
    const fields = Array.isArray(raw) ? raw as FieldLike[] : [];
    const scales: Record<string, number> = {};
    for (const field of fields) {
        const scale = field?.number?.scale;
        if (field && field.type === 'number' && Number.isInteger(scale)) scales[String(field.key)] = scale as number;
    }
    return Object.keys(scales).length ? { scales } : {};
}
