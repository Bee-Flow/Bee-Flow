/** Text rows for a native Office table. The first row fixes the number of columns. */
export function tableRowsOf(raw: unknown): string[][] | null {
    if (!Array.isArray(raw) || raw.length < 1 || raw.length > 100) return null;
    const width = Array.isArray(raw[0]) ? raw[0].length : 0;
    if (width < 1 || width > 32) return null;
    return raw.every((row) => Array.isArray(row) && row.length === width
        && row.every((cell) => typeof cell === 'string' && cell.length <= 4000)) ? raw as string[][] : null;
}
