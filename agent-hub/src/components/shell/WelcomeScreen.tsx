import type { ReactNode } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { useVueView } from '@/ui/useVueView';
import { AgentIntroduction, AgentStarters, type WelcomeAgent } from './WelcomeViews';

interface WelcomeScreenProps {
    agent?: WelcomeAgent | null;
    onSendMessage?: (prompt: string) => void;
    children?: ReactNode;
    user?: unknown;
    shieldApplies?: boolean;
    onNavigate?: (page: string) => void;
}

/** Keep the live composer between the Vue views. The embed has its own composer. */
export default function WelcomeScreen({ agent, onSendMessage, children }: WelcomeScreenProps) {
    const { t } = useTranslation();
    const intro = useVueView(() => AgentIntroduction(agent, t));
    const starters = useVueView(() => AgentStarters(agent?.starter_prompts, onSendMessage));
    return (
        <div className="flex flex-col items-center justify-center max-w-3xl mx-auto p-8 text-center animate-fade-in w-full">
            <div ref={intro} className="contents" />
            {children && <div className="w-full mb-6">{children}</div>}
            <div ref={starters} className="contents" />
        </div>
    );
}
