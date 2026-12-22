/** Creation, replacement and targeted edits build related modules together. */
export const repairIdSchema = {
    type: 'string',
    description: 'Only after a failed build in this turn. Copy its latest repairId to target the rejected proposal. Omit for the active project.',
};

export const projectFilesSchema = {
    type: 'array',
    description: 'Up to 64 related modules, styles or assets. ./ is relative to the main file, e.g. ./parts/Row.tsx or ./hooks/useRows.ts. Use lib/ for shared helpers. New files have version 0, replacements need the version from app_code_read.',
    maxItems: 64,
    items: {
        type: 'object',
        properties: { path: { type: 'string' }, text: { type: 'string' }, version: { type: 'integer' } },
        required: ['path', 'text'],
    },
};
