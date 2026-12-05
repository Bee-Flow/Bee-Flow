/**
 * "Ask AI" — the web builder's assistant panel (Builder/chat/*) as a tall
 * sheet over the build screen: the conversation this automation has had with
 * the builder (restored from its session), the turn streaming now, and the
 * composer. The flow changes behind the sheet as the drafts arrive; edits
 * are paused meanwhile, and one undo takes a whole turn back.
 *
 * Before the first message it offers whole messages a tap sends: example
 * briefs on a draft nobody has built in yet, otherwise ideas read off the
 * automation's trigger and steps (the web's AssistantWelcome).
 */

import React, { createContext, useContext, useRef } from 'react';
import { FlatList, View, type ListRenderItem, type ViewStyle } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import type { BuilderMessage } from '@/features/flow-editor/api';
import { useBuilderSession, useDraftState, type FlowDraft } from '@/features/flow-editor/hooks';
import { WorkModePicker } from '@/shared/builder';
import { useTurn } from '@/shared/stream';
import { Chip, EmptyState, Sheet } from '@/shared/ui';

import type { AppLabel } from './activity';
import { AiComposer } from './AiComposer';
import { AiMessage } from './AiMessage';
import { LiveTurn } from './LiveTurn';
import { PlanCard } from './PlanCard';
import { ReviewCards } from './ReviewCards';
import { SummaryCard } from './SummaryCard';
import { messageActivity, planOf } from './turnModel';
import type { Assistant } from './useAssistant';
import { welcomeOffers, type WelcomeDefinition } from './welcome';
import { editsBesideLiveVersion, WORK_MODE_KEY_PREFIX, WORK_MODES } from './workModes';

const makeStyles = (theme: Theme) => ({
    list: { paddingTop: theme.spacing.sm, paddingBottom: theme.spacing.md } satisfies ViewStyle,
    chips: { gap: theme.spacing.sm, paddingHorizontal: theme.spacing.lg } satisfies ViewStyle,
});

const AppLabels = createContext<AppLabel | undefined>(undefined);

function Message({ message }: { message: BuilderMessage }) {
    const t = useTranslation();
    const appLabel = useContext(AppLabels);
    return <AiMessage role={message.role} content={message.content} activity={messageActivity(message, t, appLabel)} />;
}
const renderMessage: ListRenderItem<BuilderMessage> = ({ item }) => <Message message={item} />;
const keyOf = (_m: BuilderMessage, index: number) => String(index);

function Welcome({ definition, onPick }: { definition: WelcomeDefinition | null; onPick: (text: string) => void }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    return (
        <View>
            <EmptyState
                icon="Sparkles"
                title={t('mobile.flow.ai.welcome', 'Build with the assistant')}
                message={t('mobile.flow.ai.welcome_hint', 'Describe what you want and it wires the trigger and steps for you.')}
            />
            <View style={styles.chips}>
                {welcomeOffers(definition, t).map((s) => (
                    <Chip key={s} label={s} onPress={() => onPick(s)} />
                ))}
            </View>
        </View>
    );
}

/** How the assistant works, in the composer; while a plan is built it says so instead. */
function ModePicker({ assistant, draft }: { assistant: Assistant; draft: FlowDraft }) {
    const t = useTranslation();
    const plan = assistant.ai.review.plan;
    return (
        <WorkModePicker
            modes={WORK_MODES}
            keyPrefix={WORK_MODE_KEY_PREFIX}
            value={assistant.workMode}
            onChange={assistant.setWorkMode}
            disabled={assistant.ai.streaming}
            alwaysPlanLarge={assistant.alwaysPlanLarge}
            onAlwaysPlanLargeChange={assistant.setAlwaysPlanLarge}
            planStatus={plan?.status ?? null}
            planVersion={plan?.version ?? null}
            note={editsBesideLiveVersion(draft.automation) ? t('automations.assistant.working_copy_note', 'Changes go to your working copy. Runs keep using the live version until you make this one live.') : null}
        />
    );
}

export interface AiBuilderSheetProps {
    assistant: Assistant;
    draft: FlowDraft;
    onFindings: () => void;
    appLabel?: AppLabel;
}

export function AiBuilderSheet({ assistant, draft, onFindings, appLabel }: AiBuilderSheetProps) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const list = useRef<FlatList<BuilderMessage>>(null);
    const { ai } = assistant;
    const automationId = useDraftState(draft.store, (s) => s.automationId);
    const definition = useDraftState(draft.store, (s) => s.definition ?? null);
    const snapshot = useBuilderSession(automationId).data ?? null;
    const liveTodos = useTurn(ai.turn, (s) => s.todos);
    const todos = planOf(liveTodos, snapshot);
    const header = (
        <>
            <SummaryCard summary={snapshot?.summary ?? ''} />
            <PlanCard todos={todos} />
        </>
    );
    return (
        <Sheet
            visible={assistant.open}
            onClose={() => assistant.setOpen(false)}
            title={t('mobile.flow.ai.title', 'Ask AI')}
            subtitle={ai.streaming ? t('automations.builder.act.building', 'Building') : undefined}
            scroll={false}
            tall
            footer={
                <AiComposer
                    text={assistant.text}
                    onText={assistant.setText}
                    tier={assistant.tier}
                    onTier={assistant.setTier}
                    streaming={ai.streaming}
                    onSend={() => assistant.send()}
                    onStop={ai.stop}
                    mode={<ModePicker assistant={assistant} draft={draft} />}
                    busyNote={assistant.reviewing.applying ? t('automations.assistant.applying_hint', 'Applying the proposal. You can write again in a moment.') : null}
                />
            }
        >
            <AppLabels.Provider value={appLabel}>
                <FlatList
                    ref={list}
                    data={ai.transcript}
                    renderItem={renderMessage}
                    keyExtractor={keyOf}
                    ListHeaderComponent={header}
                    ListEmptyComponent={ai.streaming ? null : <Welcome definition={definition} onPick={assistant.send} />}
                    ListFooterComponent={
                        <>
                            <LiveTurn turn={ai.turn} streaming={ai.streaming} store={draft.store} onFindings={onFindings} appLabel={appLabel} />
                            <ReviewCards assistant={assistant} />
                        </>
                    }
                    onContentSizeChange={() => list.current?.scrollToEnd({ animated: true })}
                    keyboardShouldPersistTaps="handled"
                    contentContainerStyle={styles.list}
                    testID="ai-transcript"
                />
            </AppLabels.Provider>
        </Sheet>
    );
}
