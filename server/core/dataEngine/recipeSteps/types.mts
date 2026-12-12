/**
 * The contracts of a recipe: the steps that fill a model table from the raw tables of the same app
 * (`table.recipe` of a table with `layer: "model"`).
 *
 * THE RECIPE LANGUAGE. A recipe is `{ steps: [Step, …], materialize?, refresh? }`. A step is an
 * object with exactly one key, the step's kind, whose value is the step's body:
 *
 *   { from:   "<raw table id or key>" }                                   always the first step, and only there
 *   { filter: { match?: "all" | "any", filters: [{ field, op, value? } | { any|all|not: … }] } }
 *   { derive: { "<new column>": "<expression>", … } }                    the expression language of exprTree.mts
 *   { join:   { table, on: [["<this column>", "<other column>"], …], cardinality: "n:1" | "1:1", fields?: [...], rows? } }
 *   { group:  { by: ["<column>", …], aggregates: { "<new column>": "sum(amount)", … } } }
 *   { union:  { table } }                                                 a table of the same shape
 *   { dedupe: { by: ["<column>", …], latest: "<column>" } }               keep the newest row per key
 *   { keep:   ["<column>", …] }                                           keep only these columns
 *   { rename: { "<column>": "<new name>", … } }                           new names for columns
 *   { retype: { "<column>": { to, decimal?, order? }, … } }               read text as a number, a date, a time or yes/no
 *   { unpivot: { columns: [...], name, value, year? } }                   columns (a month each) turned into rows
 *   { pivot:  { by: [...], column, value, fn, columns: [{ value, name }] } } values turned into columns (fixed when made)
 *   { conditional: { name, cases: [{ when, then }], else? } }             a new column with conditions
 *   { sort:   [{ column, desc? }, …] }                                    the order of a preview (never of the stored table)
 *   { entity: { key: [...], columns: [...], rule, order?, unknown? } }    one row per key, stable ids, an Unknown row
 *   { window: { fn, name, column?, partition?, order? } }                 a running total, a rank, the previous value, a share
 *   { picture: { every } }                                                a picture per day, week or month (the last step only)
 *
 * Every name a step reads is a column of the step before it (or of the table it names); every value
 * is bound; an expression is only ever built from its parsed tree. What a step does to the columns
 * is its LINEAGE: for every column after the step, the input columns it reads (`reads`) and how it
 * came about (`how`), and for the step as a whole the input columns that decide which rows exist
 * (`rowReads`: a filter, a join key). Column rights, personal columns and erasing follow the lineage.
 *
 * LAYER: core/, types only.
 */

/** A column of a table the recipe reads. */
export type InputRef = { table: string; field: string };

/** How a column came about. */
export type ColumnHow = 'pass' | 'derived' | 'aggregate' | 'group_key' | 'join_key';

/** The coarse type of a column: a field type, or `any` for a value whose type the text alone does not fix (NULL, a CASE). */
export type ColumnType = 'text' | 'richtext' | 'number' | 'date' | 'datetime' | 'bool' | 'select' | 'multiselect' | 'json' | 'any';

/**
 * `agg`: the aggregate function of a column a group makes (`how: 'aggregate'`). A count answers how
 * many, never a value: such a column keeps its reads (column rights follow them) but carries no
 * person's value, unless what it counts was `computed`.
 *
 * `computed`: the value was made by a formula from its reads (a derive), here or in a step before; a
 * group key and an aggregate over such a column keep the mark. A formula can turn a value into a yes
 * or no (`case when email = '…' then 1 end`), so a count of a computed column answers about the values
 * it reads, and is as personal as they are.
 */
export type Column = { key: string; type: ColumnType; reads: InputRef[]; how: ColumnHow; agg?: string; computed?: true };

/**
 * The shape after a step: its columns with their lineage, the input columns that decide which rows
 * exist, the tables read so far, and whether every row is still one row of the first table (then
 * its id is kept, and an erase of that row reaches the model table directly).
 */
export type Shape = {
    columns: Column[];
    rowReads: InputRef[];
    inputs: string[];
    rowPreserving: boolean;
};

export type ModelTableRef = { id: string; key: string; layer?: unknown; fields?: Array<{ key?: unknown; type?: unknown; id?: unknown }> };

/**
 * What a step can know: the tables of the model it may read, by id and key. `inputTable` resolves a
 * raw table, another model table, or an app table with its own storage, of THIS app; never the model
 * table itself, a linked table, a table of another app or organisation, or a system table.
 * `rawTable` is the same function under its first name.
 */
export type StepContext = {
    inputTable(ref: unknown): ModelTableRef | null;
    rawTable(ref: unknown): ModelTableRef | null;
    where: string;
};

/**
 * A condition a refresh checks before it fills the table (a join's "1" side is unique): the SQL of
 * a count that must be 0, its values, and the code and sentence of the refusal.
 */
export type StepGuard = { sql: string; params: unknown[]; code: string; message: string };

/**
 * The SQL of one step over the step before it (a CTE name), with its bound values and guards.
 * `columns`: the columns its rows carry (beside the system columns); absent, the ones it was given
 * (`CompileContext.have`).
 */
export type StepSql = { sql: string; params: unknown[]; guards?: StepGuard[]; columns?: string[] };

/**
 * What a step does to the rows, counted before it is chosen (a merge's four outcomes, the cells a
 * retype cannot read): one SELECT over the step before that answers one row, and how to read it.
 */
export type StepEffectSql = { sql: string; params: unknown[]; read(row: Record<string, unknown>): Record<string, unknown> };

/**
 * What compiling needs beyond the shape: the access predicate of each table the recipe reads, and
 * the secret of the ids of a group's rows (hex; a group refuses to compile without it).
 */
export type CompileContext = StepContext & {
    access(table: ModelTableRef): { where: string; params: unknown[] };
    rowIdKey?: () => string;
    /**
     * The columns the CTE before carries (`have`) and the columns a later step or the output reads
     * of this step (`keep`): a step makes or brings only what is read (column pruning). Absent: all.
     */
    have?: ReadonlySet<string>;
    keep?: ReadonlySet<string>;
    /** Filters a later step moved into this read (only the first step): each a filter body over the same columns. */
    pushed?: unknown[];
};

/** What the compile plan asks of a step beside its SQL (compilePlan.mts). */
export type NeedsOptions = { ordered: boolean };

/**
 * One kind of step. `check` answers the sentences of what is wrong with a body (the shape before
 * it is given; null for the first step); `lineage` the shape after it (only called when `check`
 * answered none); `compile` its SQL over the step before (a CTE name).
 */
export interface StepKind {
    kind: string;
    check(body: unknown, before: Shape | null, ctx: StepContext): string[];
    lineage(body: unknown, before: Shape | null, ctx: StepContext): Shape;
    compile(body: unknown, before: Shape | null, from: string, ctx: CompileContext): StepSql;
    /**
     * The columns of `before` this step reads, given the columns read of it (`after`). Absent: every
     * column of `before` (nothing is pruned before such a step).
     */
    needs?(body: unknown, before: Shape, after: ReadonlySet<string>, o: NeedsOptions): Set<string>;
    /**
     * Whether a filter on a column this step leaves as it is gives the same rows before the step as
     * after it, so the filter may move into the first read. Absent: no.
     */
    passesFilter?(body: unknown): boolean;
    /** The counts of what the step does (StepEffectSql), over the step before; `cap` limits every count (0: none). */
    effect?(body: unknown, before: Shape, from: string, ctx: CompileContext, cap: number): StepEffectSql;
}
