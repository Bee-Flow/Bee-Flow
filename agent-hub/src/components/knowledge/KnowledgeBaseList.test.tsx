import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { tParams } from '@/test/i18n';
import { AnswerSwitches, KnowledgeBaseList, type KnowledgeBasesState } from './KnowledgeBaseList';

const KBS = [
    { id: 'kb1', name: 'Product docs', organization_id: 'org-1', document_count: 3, total_chunks: 12 },
    { id: 'kb2', name: 'My notes' },
];

function fakeKb(patch: Partial<KnowledgeBasesState> = {}) {
    return {
        kbs: KBS, loadingKbs: false, selectedKB: null, setSelectedKB: vi.fn(), openCreateKB: vi.fn(), deleteKB: vi.fn(async () => {}),
        showCreateKB: false, useAzureKB: false, ...patch,
    } as unknown as KnowledgeBasesState;
}

describe('KnowledgeBaseList', () => {
    it('offers "Create KB" as a secondary button, never a second primary next to the host Save', () => {
        const kb = fakeKb();
        render(<KnowledgeBaseList t={tParams} kb={kb} knowledgeBaseIds={[]} toggleKBLink={() => {}} />);
        const create = screen.getByTestId('kb-create-btn');
        expect(create.className).not.toContain('--ui-primary');
        expect(screen.getByRole('heading', { name: 'Knowledge Bases (2)' }).tagName).toBe('H3');
    });

    it('opens a knowledge base from its name, links it and deletes it, each from its own control', async () => {
        const kb = fakeKb();
        const toggle = vi.fn();
        render(<KnowledgeBaseList t={tParams} kb={kb} knowledgeBaseIds={['kb1']} toggleKBLink={toggle} />);
        await userEvent.click(screen.getByRole('button', { name: /Product docs/ }));
        expect(kb.setSelectedKB).toHaveBeenCalledWith(KBS[0]);
        const link = screen.getByRole('button', { name: '✓ Linked' });
        expect(link).toHaveAttribute('aria-pressed', 'true');
        await userEvent.click(link);
        expect(toggle).toHaveBeenCalledWith('kb1');
        await userEvent.click(screen.getByTestId('kb-delete-kb2'));
        expect(kb.deleteKB).toHaveBeenCalledWith('kb2');
        expect(kb.setSelectedKB).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('kb-item-kb1')).toBeInTheDocument();
    });

    it('closes the open knowledge base when its name is clicked again', async () => {
        const kb = fakeKb({ selectedKB: KBS[0] as KnowledgeBasesState['selectedKB'] });
        render(<KnowledgeBaseList t={tParams} kb={kb} knowledgeBaseIds={[]} toggleKBLink={() => {}} />);
        const open = screen.getByRole('button', { name: /Product docs/ });
        expect(open).toHaveAttribute('aria-expanded', 'true');
        await userEvent.click(open);
        expect(kb.setSelectedKB).toHaveBeenCalledWith(null);
    });
});

describe('AnswerSwitches', () => {
    it('are real switches that the host stores', async () => {
        const onStrict = vi.fn();
        render(<AnswerSwitches t={tParams} strictKnowledge={false} onStrictKnowledgeChange={onStrict} includeSourceReferences onIncludeSourceReferencesChange={() => {}} />);
        await userEvent.click(screen.getByRole('switch', { name: 'Strict Knowledge Mode' }));
        expect(onStrict).toHaveBeenCalledWith(true);
        expect(screen.getByRole('switch', { name: 'Include Source References' })).toHaveAttribute('aria-checked', 'true');
    });

    it('draw nothing when the host stores neither', () => {
        const { container } = render(<AnswerSwitches t={tParams} strictKnowledge={false} includeSourceReferences={false} />);
        expect(container).toBeEmptyDOMElement();
    });
});
