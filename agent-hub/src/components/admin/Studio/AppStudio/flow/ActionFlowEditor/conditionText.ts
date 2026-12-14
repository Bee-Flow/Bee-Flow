import { parseExpr } from '@shared/expr/engine.mjs';
import type { TranslateFn } from '@/hooks/useTranslation';
import { isObject } from '../../state/actionSteps';

function pathText(value: unknown): string | null {
    if (!Array.isArray(value) || value.length < 2) return null;
    if (!value.every(segment => isObject(segment) && segment.kind === 'name' && typeof segment.v === 'string')) return null;
    const [scope, ...names] = value.map(segment => String(segment.v));
    if (!['form', 'vars', 'item', 'params', 'result'].includes(scope)) return null;
    return names.map(name => name.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2')).join(' › ');
}

function operand(node: unknown, t: TranslateFn): string | null {
    if (!isObject(node)) return null;
    switch (node.kind) {
        case 'num': return String(node.v);
        case 'str': return typeof node.v === 'string' ? '“' + node.v + '”' : null;
        case 'bool': return node.v ? t('studio_logic.yes', 'yes') : t('studio_logic.no', 'no');
        case 'path': return pathText(node.segments);
        default: return null;
    }
}

function comparison(op: unknown, t: TranslateFn): string | null {
    switch (op) {
        case '==': return t('studio_logic.equals', 'equals');
        case '!=': return t('studio_logic.differs', 'differs from');
        case '>': return t('studio_logic.greater', 'is greater than');
        case '<': return t('studio_logic.less', 'is less than');
        case '>=': return t('studio_logic.at_least', 'is at least');
        case '<=': return t('studio_logic.at_most', 'is at most');
        default: return null;
    }
}

/** Only phrase simple comparisons the real expression parser recognises. Keep the original in the editor. */
export function conditionText(expr: string, t: TranslateFn) {
    try {
        const node = parseExpr(expr);
        if (node.kind !== 'binop' || node.a.kind !== 'path') return expr;
        const left = operand(node.a, t);
        const right = operand(node.b, t);
        const op = comparison(node.op, t);
        return left && right && op ? `${left} ${op} ${right}` : expr;
    } catch {
        return expr;
    }
}
