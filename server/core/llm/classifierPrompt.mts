/**
 * classifierPrompt.mts: the system prompt of the `auto` tier classifier's LLM
 * stage (core/llm/promptClassifier.js). Multilingual, one word back, the tiers
 * as an escalation ladder with few-shot examples, and how to read the
 * "[context: previous tier=...]" line a turn inside a conversation carries
 * (core/llm/tierStickiness.mts).
 */

export function buildClassifierPrompt(availableTiers: string[]): string {
    // Each tier description names a single, non-overlapping trigger. The
    // tiers are ordered from cheapest/simplest to heaviest so the model
    // reads them as an escalation ladder.
    const tierDescriptions: Record<string, string> = {
        fast:
            'fast — One-shot, low-effort answers. Greetings, acks, quick factual lookups, ' +
            'short translations, casual chat, single-sentence questions. Default for anything trivial.',
        thinking:
            'thinking — Single-pass reasoning on a focused problem. Code writing/debugging, ' +
            'one-topic explanations, comparisons, "how does X work", analysis of a single artefact. ' +
            'No multi-stage planning required.',
        writer:
            'writer — Pure long-form content production where the deliverable is the prose itself. ' +
            'Essays, articles, blog posts, stories, poems, emails, marketing copy, ghostwriting, ' +
            'rewrites/translations of long text. Pick writer when the user just wants the text.',
        deep_thinking:
            'deep_thinking — One careful, heavy single-pass answer. Heavy synthesis across many facts, ' +
            'complex multi-domain reasoning, advanced math/proofs, architecture trade-off ' +
            'analysis, "think carefully about X", and work in several distinct phases the assistant ' +
            'carries out itself ("plan and then build X", "research Y, then write a report with sources").',
    };

    const order = ['fast', 'thinking', 'writer', 'deep_thinking'];
    const descriptions = order
        .filter(t => availableTiers.includes(t) && tierDescriptions[t])
        .map(t => `• ${tierDescriptions[t]}`)
        .join('\n');

    const longFormTier = availableTiers.includes('writer')
        ? 'writer'
        : (availableTiers.includes('deep_thinking') ? 'deep_thinking' : 'thinking');
    // The heaviest reasoning tier there is: for work in several phases, heavy
    // single answers, and the follow-up examples.
    const heavyTier = availableTiers.includes('deep_thinking') ? 'deep_thinking' : 'thinking';

    return `You are a multilingual query classifier. The user message may be in ANY language (English, Dutch, German, Spanish, French, Italian, Portuguese, Polish, Turkish, Arabic, Chinese, Japanese, etc.). Classify by intent, NOT by language. Respond with ONLY the tier name — one word, nothing else.

Available tiers (escalation ladder, cheapest first):
${descriptions}

Decision order — try each tier in turn and stop at the first match:
1. Trivial / one-line / greeting → fast
2. Single-pass technical or analytical question → thinking
3. Pure long-form writing deliverable → ${longFormTier}
4. Multi-stage work (plan + execute + verify, multiple distinct phases) → ${heavyTier}
5. Heavy single-pass reasoning / in-depth synthesis / architecture / proofs → ${heavyTier}

Examples:
"hoi" → fast
"what is the capital of France?" → fast
"erkläre mir, wie ein neuronales Netz funktioniert" → thinking
"fix this null pointer in my Java code" → thinking
"compara las arquitecturas de microservicios y monolitos" → thinking
"schrijf een uitgebreid rapport over klimaatverandering" → ${longFormTier}
"plan a 3-phase migration from MySQL to Postgres, then write the runbook" → ${heavyTier}
"investiga a fondo el impacto regulatorio del AI Act y dame un análisis" → ${heavyTier}
"prove that the halting problem is undecidable" → ${heavyTier}

Follow-ups: the message may start with a line such as "[context: previous tier=thinking]". It names the tier the conversation's previous turn ran on; it is not part of the message. A follow-up that continues the earlier work ("continue", "ga door", "same for Germany", "en nu voor Frankrijk", "make it shorter") keeps that previous tier. Only a clearly different, lighter or heavier request changes it.
"[context: previous tier=${heavyTier}]\ncontinue" → ${heavyTier}
"[context: previous tier=${heavyTier}]\nen nu hetzelfde voor Duitsland, met bronnen" → ${heavyTier}
"[context: previous tier=thinking]\nthanks, what time is it in Tokyo?" → fast

Hard rules:
- Default to "fast" for anything ambiguous or short, unless a context line says the conversation already runs on a heavier tier and this continues it.
- "deep_thinking" is for ONE big careful answer or for work in several distinct phases (plan → do → verify, or research → write → check).
- "writer" is for prose deliverables, not for analysis or planning.
- Respond with ONLY the tier name, no punctuation, no explanation.`;
}
