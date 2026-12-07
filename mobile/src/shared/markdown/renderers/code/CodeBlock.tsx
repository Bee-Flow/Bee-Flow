/**
 * A fenced code block, as the web's CollapsibleCodeBlock draws it: the dark
 * panel whatever the theme, a header with the language and Copy, GitHub Dark
 * highlighting, and the web's fold (mirror/codeFold.ts): a block longer than
 * 25 lines shows 12 here. While the answer is still writing it, the block shows
 * its newest 12 lines under a live line count, so the answer does not grow with
 * the code; once complete it shows its first 12 behind a fade, with "Show all
 * N lines". The rule is a line count, never a measured height, so the block
 * has its final shape in its first frame. Lines scroll sideways rather than
 * wrap — a wrapped shell command is unreadable and uncopyable — and the text
 * stays selectable.
 */

import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { perTheme, useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { useMarkdownEnv } from '@/shared/markdown/env';
import { codeFold, codeLineCount } from '@/shared/markdown/mirror/codeFold';
import { Icon } from '@/shared/ui';

import { CodeHeader } from './CodeHeader';
import { CODE_PANEL, SCOPE_STYLES } from './codeTheme';
import type { CodeRun } from './hljsHtml';
import { languageLabel } from './languages';
import { useHighlight } from './useHighlight';
import { GradientFill } from '../rich/GradientFill';

/** Lines a folded or streaming block shows on the phone (the web shows 20). */
export const PHONE_VISIBLE_LINES = 12;
const LINE_HEIGHT = 19;
const PADDING_VERTICAL = 9;

const sheet = perTheme((theme: Theme) =>
    StyleSheet.create({
        panel: {
            backgroundColor: CODE_PANEL.background,
            borderRadius: 8,
            borderWidth: 1,
            borderColor: CODE_PANEL.border,
            overflow: 'hidden',
        },
        folded: { maxHeight: PHONE_VISIBLE_LINES * LINE_HEIGHT + 2 * PADDING_VERTICAL, overflow: 'hidden' },
        code: { ...theme.type.code, lineHeight: LINE_HEIGHT, color: CODE_PANEL.text, paddingHorizontal: 12, paddingVertical: PADDING_VERTICAL },
        fade: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 50 },
        toggle: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 4,
            paddingVertical: 6,
            borderTopWidth: 1,
            borderTopColor: theme.colors.borderSubtle,
            backgroundColor: 'rgba(255,255,255,0.03)',
        },
        toggleText: { fontSize: 11, fontWeight: '600', color: theme.colors.accentPrimary },
    }),
);

const FADE = [
    { color: CODE_PANEL.background, opacity: 0 },
    { color: CODE_PANEL.background, opacity: 1 },
];

/** Where the last `count` lines of `code` start. */
export function lastLinesStart(code: string, count: number): number {
    let at = code.length;
    for (let seen = 0; seen < count; seen += 1) {
        at = code.lastIndexOf('\n', at - 1);
        if (at < 0) return 0;
    }
    return at + 1;
}

/** The runs from character `from` on, the run it falls in cut there. */
export function runsFrom(runs: CodeRun[], from: number): CodeRun[] {
    const out: CodeRun[] = [];
    let at = 0;
    for (const run of runs) {
        const end = at + run.text.length;
        if (end > from) out.push(at >= from ? run : { text: run.text.slice(from - at), scope: run.scope });
        at = end;
    }
    return out;
}

export function CodeBlock({ code, language, live = false }: { code: string; language: string; live?: boolean }) {
    const styles = useThemedStyles(sheet);
    const { t, theme } = useMarkdownEnv();
    const runs = useHighlight(code, language);
    const [expanded, setExpanded] = useState(false);
    const lines = codeLineCount(code);
    const fold = codeFold({ lines, live, userExpanded: expanded, visibleLines: PHONE_VISIBLE_LINES });
    const windowed = fold === 'streaming-tail' || fold === 'folded';
    // While it is written, a long block shows its newest lines only.
    const from = fold === 'streaming-tail' ? lastLinesStart(code, PHONE_VISIBLE_LINES) : 0;
    const label = fold === 'streaming-tail'
        ? t('chat.code.writing_lines', 'Writing… {count} lines', { count: lines })
        : languageLabel(language);
    const toggleLabel = windowed
        ? t('chat.code.show_all_lines', 'Show all {count} lines', { count: lines })
        : t('chat.code.show_less', 'Show less');

    return (
        <View style={styles.panel}>
            <CodeHeader label={label} code={code} />
            <View style={fold === 'folded' ? styles.folded : undefined}>
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                    <Text selectable style={styles.code}>
                        {runs
                            ? runsFrom(runs, from).map((run, i) => (
                                  <Text key={i} style={run.scope ? SCOPE_STYLES[run.scope] : undefined}>
                                      {run.text}
                                  </Text>
                              ))
                            : code.slice(from)}
                    </Text>
                </ScrollView>
                {fold === 'folded' ? (
                    <View style={styles.fade} pointerEvents="none">
                        <GradientFill stops={FADE} angle={180} />
                    </View>
                ) : null}
            </View>
            {fold !== 'growing' ? (
                <Pressable
                    onPress={() => setExpanded(windowed)}
                    accessibilityRole="button"
                    accessibilityLabel={toggleLabel}
                    accessibilityState={{ expanded: !windowed }}
                    style={styles.toggle}
                >
                    <Icon name={windowed ? 'ChevronDown' : 'ChevronUp'} size={12} color={theme.colors.accentPrimary} />
                    <Text style={styles.toggleText}>{toggleLabel}</Text>
                </Pressable>
            ) : null}
        </View>
    );
}
