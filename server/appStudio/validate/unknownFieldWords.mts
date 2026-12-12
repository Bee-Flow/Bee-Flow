/**
 * The sentence a person reads for a reference to a field its table does not have (refs.js checkFieldRef),
 * in their language: the table and its fields by the names the data model gives them, the missing field by
 * the key the app wrote (it has no name: it does not exist). Without the model at hand, the ids stand in.
 * The finding's English `message` and `hint` stay as they are, for the AI builder.
 */

type Msg = { key: string; values: { field: string; table: string; fields: string } };
type Ctx = { dataMeasureModel?: unknown };

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const named = (o: Record<string, unknown>, fallback: string): string => (typeof o.name === 'string' && o.name.trim() ? o.name.trim() : fallback);

export function unknownFieldMsg(ctx: Ctx, tableId: string, fieldKey: string, fieldKeys: Iterable<string>): Msg {
    const model = ctx.dataMeasureModel;
    const table = isObject(model) && Array.isArray(model.tables) ? model.tables.find((t) => isObject(t) && t.id === tableId) as Record<string, unknown> | undefined : undefined;
    const fieldsOf = table && Array.isArray(table.fields) ? table.fields.filter(isObject) : [];
    const nameOf = (key: string): string => {
        const f = fieldsOf.find((x) => x.key === key);
        return f ? named(f, key) : key;
    };
    return {
        key: 'studio_validate.unknown_field',
        values: { field: fieldKey, table: table ? named(table, tableId) : tableId, fields: Array.from(fieldKeys, nameOf).join(', ') },
    };
}
