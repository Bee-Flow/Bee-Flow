/** The same descriptor check for reading a file through a visible row, saving
 * an upload and keeping referenced files during retention. */
type Row = Record<string, unknown>;

function descriptorId(item: unknown, includeLegacy: boolean) {
    if (!item || typeof item !== 'object') return null;
    const { kind, fileId, attachmentId } = item as Row;
    if (includeLegacy && !fileId && !kind && typeof attachmentId === 'string') return attachmentId;
    return (!kind || kind === 'studio_attachment') && typeof fileId === 'string' ? fileId : null;
}

/** Older rows can contain a JSON string inside JSON. Unwrap only a bounded number of times. */
export function fileIds(value: unknown, includeLegacy = false): string[] {
    let v = value;
    for (let i = 0; i < 3 && typeof v === 'string'; i++) {
        try { v = JSON.parse(v); } catch { return []; }
    }
    const ids: string[] = [];
    for (const item of Array.isArray(v) ? v : [v]) {
        const id = descriptorId(item, includeLegacy);
        if (id) ids.push(id);
    }
    return ids;
}

export function fileIdsFromRows(fileFields: Array<{ key: string }>, rows: Row[] | undefined, includeLegacy = false): string[] {
    const ids: string[] = [];
    for (const row of rows ?? []) {
        for (const field of fileFields) ids.push(...fileIds(row[field.key], includeLegacy));
    }
    return ids;
}
