/**
 * The assistant's questions, one at a time — the web's
 * Builder/chat/QuestionsCard.tsx. The model asks all of them in one round
 * (at most six); the card walks through them and one "Send answers" submits
 * everything. The first option is the model's recommendation and is
 * preselected, so skipping ahead never sends an unanswered question. A tap on
 * an option moves on after a beat; the last row takes a typed answer.
 *
 * The card knows nothing of what is being built: it gets the questions and
 * hands back the text for the model plus the list for the chat.
 */

import React, { useEffect, useRef, useState } from 'react';
import { Pressable, View, type ViewStyle } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { InlineMarkdown } from '@/shared/markdown';
import { Button, Icon, Text, TextField } from '@/shared/ui';

import { makeReviewCardStyles } from './cardStyles';
import { answersToText, collectAnswers, typedAnswer, type QuestionPicks } from './planModel';
import type { BuilderQuestion, QuestionAnswer } from './types';

export interface QuestionsCardProps {
    questions: readonly BuilderQuestion[] | null | undefined;
    onAnswer: (text: string, answers: QuestionAnswer[]) => void;
}

const ADVANCE_MS = 150;

const makeStyles = (theme: Theme) => ({
    ...makeReviewCardStyles(theme),
    progress: { flexDirection: 'row', gap: theme.spacing.xs, paddingHorizontal: theme.spacing.md, paddingTop: theme.spacing.md } satisfies ViewStyle,
    segment: { flex: 1, height: 16, justifyContent: 'center' } satisfies ViewStyle,
    bar: { height: 6, borderRadius: 3, backgroundColor: theme.colors.bgSecondary } satisfies ViewStyle,
    barDone: { backgroundColor: theme.colors.typeAi, opacity: 0.45 } satisfies ViewStyle,
    barNow: { backgroundColor: theme.colors.typeAi } satisfies ViewStyle,
    other: { flex: 1 } satisfies ViewStyle,
});

type Styles = ReturnType<typeof makeStyles>;

function Badge({ n, selected, styles }: { n: number; selected: boolean; styles: Styles }) {
    return (
        <View style={[styles.badge, selected && styles.badgeOn]}>
            {selected ? <Icon name="Check" size={12} color={styles.onAi.color} /> : <Text variant="caption" style={styles.badgeText}>{String(n)}</Text>}
        </View>
    );
}

function Progress({ ids, step, onJump, styles }: { ids: string[]; step: number; onJump: (i: number) => void; styles: Styles }) {
    const t = useTranslation();
    if (ids.length < 2) return null;
    return (
        <View style={styles.progress}>
            {ids.map((id, i) => (
                <Pressable key={id} style={styles.segment} onPress={() => onJump(i)} accessibilityRole="button"
                    accessibilityLabel={t('automations.assistant.questions_jump', 'Go to question {n}', { n: i + 1 })} accessibilityState={{ selected: i === step }}>
                    <View style={[styles.bar, i < step && styles.barDone, i === step && styles.barNow]} />
                </Pressable>
            ))}
        </View>
    );
}

interface StepProps {
    q: BuilderQuestion;
    picks: QuestionPicks;
    onPick: (index: number) => void;
    onOther: (text: string) => void;
    styles: Styles;
}

function QuestionStep({ q, picks, onPick, onOther, styles }: StepProps) {
    const t = useTranslation();
    const typed = typedAnswer(q.id, picks);
    const chosen = picks.picked[q.id] ?? 0;
    return (
        <View style={styles.body}>
            <InlineMarkdown value={q.prompt} variant="body" weight="semibold" />
            {q.options.map((option, j) => {
                const selected = !typed && chosen === j;
                return (
                    <Pressable key={`${q.id}-${j}`} style={[styles.row, selected && styles.rowOn]} onPress={() => onPick(j)}
                        accessibilityRole="radio" accessibilityState={{ selected }} testID={`question-option-${j}`}>
                        <Badge n={j + 1} selected={selected} styles={styles} />
                        <View style={styles.rowText}>
                            <InlineMarkdown value={option} variant="body" />
                            {j === 0 ? <Text variant="caption" tone="tertiary">{t('automations.assistant.suggested', 'suggested')}</Text> : null}
                        </View>
                    </Pressable>
                );
            })}
            <View style={[styles.row, !!typed && styles.rowOn]}>
                <Badge n={q.options.length + 1} selected={!!typed} styles={styles} />
                <View style={styles.other}>
                    <TextField
                        value={picks.otherText[q.id] || ''}
                        onChangeText={onOther}
                        placeholder={t('automations.assistant.questions_other_placeholder', 'Type your own answer')}
                        accessibilityLabel={t('automations.assistant.questions_other', 'Other…')}
                        testID="question-other"
                    />
                </View>
            </View>
        </View>
    );
}

function Footer({ total, step, onBack, onNext, onSend, styles }: {
    total: number; step: number; onBack: () => void; onNext: () => void; onSend: () => void; styles: Styles;
}) {
    const t = useTranslation();
    const last = step === total - 1;
    const next = total === 1
        ? t('automations.assistant.questions_send_one', 'Send answer')
        : last ? t('automations.assistant.questions_send', 'Send answers') : t('automations.assistant.questions_next', 'Next');
    return (
        <View style={styles.foot}>
            {total > 1 && !last ? (
                <Button variant="ghost" size="sm" label={t('automations.assistant.questions_use_suggested', 'Use suggestions for the rest')} onPress={onSend} testID="questions-suggested" />
            ) : null}
            {total > 1 ? <Button variant="secondary" size="sm" label={t('automations.assistant.questions_back', 'Back')} onPress={onBack} disabled={step === 0} /> : null}
            <Button size="sm" label={next} iconName="ArrowRight" onPress={onNext} testID="questions-next" />
        </View>
    );
}

const EMPTY: QuestionPicks = { picked: {}, otherOn: {}, otherText: {} };

function useAdvanceTimer() {
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const clear = () => {
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
    };
    useEffect(() => clear, []);
    return { clear, later: (fn: () => void) => { clear(); timer.current = setTimeout(fn, ADVANCE_MS); } };
}

export function QuestionsCard({ questions, onAnswer }: QuestionsCardProps) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const [step, setStep] = useState(0);
    const [picks, setPicks] = useState<QuestionPicks>(EMPTY);
    const advance = useAdvanceTimer();
    if (!questions?.length) return null;
    const total = questions.length;
    const at = Math.min(step, total - 1);
    const q = questions[at] as BuilderQuestion;
    const send = () => {
        advance.clear();
        const list = collectAnswers(questions, picks);
        onAnswer(answersToText(list), list);
    };
    const goTo = (to: number) => {
        advance.clear();
        setStep(Math.max(0, Math.min(total - 1, to)));
    };
    const pick = (j: number) => {
        setPicks((p) => ({ ...p, picked: { ...p.picked, [q.id]: j }, otherOn: { ...p.otherOn, [q.id]: false } }));
        if (at < total - 1) advance.later(() => setStep((s) => Math.min(total - 1, s + 1)));
    };
    const other = (text: string) => setPicks((p) => ({ ...p, otherText: { ...p.otherText, [q.id]: text }, otherOn: { ...p.otherOn, [q.id]: true } }));
    const sub = total > 1
        ? `${t('automations.assistant.questions_progress', 'Question {n} of {total}', { n: at + 1, total })}${q.header ? ` · ${q.header}` : ''}`
        : t('automations.assistant.questions_hint', 'Choose an answer for each question, or add your own.');
    return (
        <View style={styles.card} testID="questions-card">
            <View style={styles.head}>
                <View style={styles.tile}><Icon name="MessageCircleQuestion" size={16} color={styles.ai.color} /></View>
                <View style={styles.headText}>
                    <Text variant="body" weight="semibold">{t('automations.assistant.questions', 'A few questions before continuing')}</Text>
                    <Text variant="caption" tone="tertiary">{sub}</Text>
                </View>
            </View>
            <Progress ids={questions.map((x) => x.id)} step={at} onJump={goTo} styles={styles} />
            <QuestionStep q={q} picks={picks} onPick={pick} onOther={other} styles={styles} />
            <Footer total={total} step={at} onBack={() => goTo(at - 1)} onNext={() => (at === total - 1 ? send() : goTo(at + 1))} onSend={send} styles={styles} />
        </View>
    );
}
