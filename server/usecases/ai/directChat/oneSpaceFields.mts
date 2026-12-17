/** Live hosts give stable, opaque identities only to form fields. Position
 * based buttons, navigation, immediate posts and native tools stay separate.
 * No document text, DOM selector or editor key is encoded in the identity. */
import { z } from 'zod';
import { pageLine, type ToolPage } from '../../../core/conversation/oneSpacePage.mts';

export const EXTRA_FIELDS = 11;
const fieldId = /^field_[1-9]\d{0,14}_[1-9]\d{0,14}$/;
const plain = z.string().max(500).transform(text => text.replace(/(?:\r\n?|\n|\t)+/g, ' ').trim())
    .pipe(pageLine(500)).refine(text => !/[<>@\p{Cf}\u2028\u2029]/u.test(text));
const field = z.strictObject({
    controlId: z.string().regex(fieldId), value: plain.optional(), askApproval: z.boolean().optional(),
});
const sequence = field.extend({ nextFields: z.array(field).min(1).max(EXTRA_FIELDS).optional() });
type Field = z.infer<typeof field>;
type Step = { input: Field; target: ToolPage['controls'][number] };
export type FieldPlan = { app: string; scope: string; steps: Step[] };

function isFieldRequest(raw: unknown) {
    return !!raw && typeof raw === 'object' && ('nextFields' in raw ||
        ('controlId' in raw && typeof raw.controlId === 'string' && fieldId.test(raw.controlId)));
}

// undefined means a regular single action. Never downgrade malformed plans
// to their first action, even when that first field would be valid alone.
export function planFields(page: ToolPage, raw: unknown): FieldPlan | null | undefined {
    if (!isFieldRequest(raw)) return;
    const parsed = sequence.safeParse(raw);
    if (!parsed.success) return null;
    const { nextFields = [], ...first } = parsed.data;
    const scope = first.controlId.split('_')[1];
    const steps: Step[] = [];
    const repeated = new Set<string>();
    for (const input of [first, ...nextFields]) {
        const target = page.controls.find(control => control.id === input.controlId);
        if (!target || target.kind === 'focus' || (target.kind === 'fill') !== !!input.value) return null;
        if (input.controlId.split('_')[1] !== scope) return null;
        const key = JSON.stringify([input.controlId, input.value]);
        if (repeated.has(key)) return null;
        repeated.add(key);
        steps.push({ input: first.askApproval ? { ...input, askApproval: true } : input, target });
    }
    return { app: page.app, scope: page.app + '/' + scope, steps };
}

type Reply = { status?: string; stopped?: boolean; latestScreen?: unknown; error?: string };
export async function fillFields(plan: FieldPlan, current: () => ToolPage, run: (input: Field) => Promise<Reply>,
    stop: (reason: string) => Reply) {
    let completedFields = 0;
    let reply: Reply = {};
    for (const { input, target } of plan.steps) {
        const page = current();
        const field = page.controls.find(control => control.id === target.id);
        if (page.app !== plan.app || field?.kind !== target.kind || field.label !== target.label) {
            return { ...stop('The form changed. No further fields were edited.'), completedFields };
        }
        reply = await run(input);
        if (reply.stopped || reply.status !== 'applied' || !reply.latestScreen) return { ...reply, completedFields };
        completedFields++;
    }
    return plan.steps.length === 1 ? reply : { ...reply, completedFields };
}
