/** A call the model is still writing shows as a step at once, and the facts of a finished step stay on it. */

import { stepFactsOf, toolEnded, toolPending, toolPendingCleared, toolStarted } from './handlers';
import type { ToolActivity } from './types';

const turn = (): { tools: ToolActivity[] } => ({ tools: [] });

it('announces a call by name, once, and tool_start turns that row into the running step', () => {
    const t = turn();
    toolPending(t, { name: 'create_word_document' });
    toolPending(t, { name: 'create_word_document' });
    expect(t.tools).toHaveLength(1);
    expect(t.tools[0]).toMatchObject({ name: 'create_word_document', status: 'running', preparing: true });

    toolStarted(t, { name: 'create_word_document', args: { title: 'Plan' } });
    expect(t.tools).toHaveLength(1);
    expect(t.tools[0]).toMatchObject({ name: 'create_word_document', status: 'running', args: { title: 'Plan' } });
    expect(t.tools[0]?.preparing).toBeUndefined();
});

it('takes the row back when the call turned out unusable', () => {
    const t = turn();
    toolPending(t, { name: 'office_edit' });
    toolPendingCleared(t, { name: 'office_edit' });
    expect(t.tools).toEqual([]);
});

it('keeps the effect, the web sources and the listed names of a finished step', () => {
    const t = turn();
    toolStarted(t, { name: 'agent_search', args: { query: 'q' } });
    toolEnded(t, {
        name: 'agent_search', result: '# Search Results', effect: 'reads',
        sources: [{ title: 'One', url: 'https://one.example/a' }, { title: 'Bad', url: 'javascript:alert(1)' }, 'junk'],
        summary: { items: ['a', 7, 'b'], total: 9 },
    });
    expect(t.tools[0]).toMatchObject({
        status: 'done', effect: 'reads',
        sources: [{ title: 'One', url: 'https://one.example/a' }],
        summary: { items: ['a', 'b'], total: 9 },
    });
});

it('reads nothing out of a row that carries no facts, or junk', () => {
    expect(stepFactsOf({})).toEqual({});
    expect(stepFactsOf({ effect: 'deletes', sources: 'x', summary: { items: [] } })).toEqual({});
});
