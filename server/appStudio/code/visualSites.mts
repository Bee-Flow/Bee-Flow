/** Collect project-defined JSX component calls, including a named import alias.
 * The TS checker sees normal JSX. The JSX runtime consumes the private attribute
 * before rendering the component, so the component never receives a new prop. */
type Ast = Record<string, unknown>;
type SymbolRef = { name: string; from?: string };
export type Site = SymbolRef & { id: string; owner?: string; parent?: string; repeated?: boolean; position: number };
const object = (v: unknown): Ast => v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Ast : {};
const nodes = (v: unknown) => Array.isArray(v) ? v.map(object) : [];

export function declaredOwner(node: Ast) {
    if (!['FunctionDeclaration', 'ClassDeclaration', 'VariableDeclarator'].includes(String(node.type))) return;
    const name = object(node.id).name;
    if (typeof name === 'string' && /^[A-Z]/u.test(name)) return name;
}

function registerImports(node: Ast, refs: Map<string, SymbolRef>) {
    const from = object(node.source).value;
    if (typeof from !== 'string' || (!from.startsWith('.') && !from.startsWith('@/') && !from.startsWith('/'))) return;
    for (const spec of nodes(node.specifiers)) {
        const name = spec.type === 'ImportDefaultSpecifier' ? 'default' : object(spec.imported).name;
        const local = object(spec.local).name;
        if (typeof name === 'string' && typeof local === 'string') refs.set(local, { from, name });
    }
}

export function projectSymbols(body: unknown[]) {
    const refs = new Map<string, SymbolRef>();
    let main: string | undefined;
    for (const node of nodes(body)) {
        if (node.type === 'ImportDeclaration') registerImports(node, refs);
        const value = node.declaration ? object(node.declaration) : node;
        if (node.type === 'ExportDefaultDeclaration') {
            main = declaredOwner(value) || (typeof value.name === 'string' ? value.name : 'default');
        }
        for (const part of [value, ...nodes(value.declarations)]) {
            const name = declaredOwner(part);
            if (name) refs.set(name, { name });
        }
    }
    return { refs, main };
}
