/** React Refresh identities are scoped to a module. Calls are inert outside the
 * editor runtime. Only stable top-level declarations are registered. */
type Ast = Record<string, unknown>;
const object = (v: unknown): Ast => v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Ast : {};

function collectCalls(raw: unknown, calls: string[]) {
    const node = object(raw);
    if (!node.type) return;
    if (node.type === 'CallExpression' || node.type === 'OptionalCallExpression') {
        const f = object(node.callee);
        const name = f.name || object(f.property).name;
        if (typeof name === 'string' && /^use[A-Z0-9]/u.test(name)) calls.push(name);
    }
    for (const child of Object.values(node)) {
        if (Array.isArray(child)) {
            for (const item of child) collectCalls(item, calls);
        } else if (child && typeof child === 'object') collectCalls(child, calls);
    }
}

function registration(decl: Ast, prefix: string) {
    const name = object(decl.id).name;
    if (typeof name !== 'string' || !/^[A-Z][a-zA-Z0-9_$]*$/u.test(name) || decl.declare) return '';
    const value = decl.type === 'VariableDeclarator' ? object(decl.init) : decl;
    if (!['ArrowFunctionExpression', 'FunctionExpression', 'FunctionDeclaration', 'CallExpression'].includes(String(value.type))) return '';
    const calls: string[] = [];
    collectCalls(value, calls);
    return `\n;globalThis.__bfComponentFamily?.(${name}, "${prefix}${name}", "${calls.join('|')}");`;
}

export function refreshFamilies(body: unknown[], prefix: string) {
    const lines: string[] = [];
    for (const raw of body) {
        const node = object(raw);
        const decl = object(node.declaration ?? node);
        if (decl.type === 'FunctionDeclaration') lines.push(registration(decl, prefix));
        if (decl.type === 'VariableDeclaration' && Array.isArray(decl.declarations) && !decl.declare) {
            for (const item of decl.declarations) lines.push(registration(object(item), prefix));
        }
    }
    return lines.join('');
}
