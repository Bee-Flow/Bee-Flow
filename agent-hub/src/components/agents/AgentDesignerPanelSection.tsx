import React from 'react';
import { Check, Share2 } from 'lucide-react';
import type { AgentFormData } from './AgentEditorUI';
import { TranslateParams } from '../../hooks/useTranslation';
import type { PanelAgent } from './AgentDesignerPanel.types';
import { Button } from '@/ui/Button';

/**
 * The footer of the agent panel: delete and publish on the left, cancel and save on the right.
 * Save is the one primary; delete is secondary here, its confirmation holds the danger button.
 */
export function AgentDesignerPanelSection({ agent, handleDelete, t, togglePublish, formData, onClose, saveAgent, saving }: { agent: PanelAgent | null | undefined; handleDelete: () => Promise<void>; t: (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams | null) => string; togglePublish: () => Promise<void>; formData: AgentFormData; onClose: React.MouseEventHandler<HTMLButtonElement>; saveAgent: () => Promise<void>; saving: boolean; }) {
    return <div className="flex items-center justify-between gap-2 border-t border-[var(--ui-border)] px-4 py-3">
        <div className="flex items-center gap-2">
            {agent && (
                <>
                    <Button variant="secondary" onClick={() => { void handleDelete(); }} data-testid="agent-delete-btn">
                        {t('common.delete')}
                    </Button>
                    <Button variant="secondary" icon={formData.isPublished ? Check : Share2} onClick={() => { void togglePublish(); }} aria-pressed={!!formData.isPublished}>
                        {formData.isPublished ? t('agent.published') : t('agent.publish')}
                    </Button>
                </>
            )}
        </div>
        <div className="flex items-center gap-2">
            <Button variant="ghost" onClick={onClose}>
                {t('common.cancel')}
            </Button>
            <Button
                variant="primary"
                onClick={() => { void saveAgent(); }}
                disabled={saving || !formData.name.trim()}
                data-testid="agent-save-btn"
            >
                {saving ? t('agent.saving') : agent ? t('agent.save_changes') : t('agent.create_agent')}
            </Button>
        </div>
    </div>;
}
