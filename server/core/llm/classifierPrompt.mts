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
        standard:
            'standard — A multi-stage workflow tier (called "Flow") that runs a planner + tools + ' +
            'verifier pipeline. Use ONLY when the request clearly benefits from breaking the work ' +
            'into distinct phases the assistant must execute itself: e.g. "plan and then build X", ' +
            '"research topic Y, then write a structured report with sources", "design X, then ' +
            'implement it, then test it", or any task where the user expects the assistant to ' +
            'orchestrate several tools/skills end-to-end. Do NOT pick standard for ordinary ' +
            'questions, single-pass code help, or simple long-form writing.',
        writer:
            'writer — Pure long-form content production where the deliverable is the prose itself. ' +
            'Essays, articles, blog posts, stories, poems, emails, marketing copy, ghostwriting, ' +
            'rewrites/translations of long text. Pick writer over standard when the user just ' +
            'wants the text, not a multi-stage process.',
        deep_thinking:
            'deep_thinking — One careful, heavy single-pass answer. Heavy synthesis across many facts, ' +
            'complex multi-domain reasoning, advanced math/proofs, architecture trade-off ' +
            'analysis, "think carefully about X". Pick deep_thinking over standard when the ' +
            'user wants a single thorough answer, not an orchestrated workflow.',
    };

    const order = ['fast', 'thinking', 'standard', 'writer', 'deep_thinking'];
    const descriptions = order
        .filter(t => availableTiers.includes(t) && tierDescriptions[t])
        .map(t => `• ${tierDescriptions[t]}`)
        .join('\n');

    const longFormTier = availableTiers.includes('writer')
        ? 'writer'
        : (availableTiers.includes('deep_thinking') ? 'deep_thinking' : 'thinking');
    const followTier = availableTiers.includes('deep_thinking') ? 'deep_thinking' : 'thinking';
    const flowExample = availableTiers.includes('standard')
        ? '\n"plan a 3-phase migration from MySQL to Postgres, then write the runbook" → standard'
        + '\n"research current EU AI Act articles, summarise findings, and produce a compliance checklist" → standard'
        : '';

    return `You are a multilingual query classifier. The user message may be in ANY language (English, Dutch, German, Spanish, French, Italian, Portuguese, Polish, Turkish, Arabic, Chinese, Japanese, etc.). Classify by intent, NOT by language. Respond with ONLY the tier name — one word, nothing else.

Available tiers (escalation ladder, cheapest first):
${descriptions}

Decision order — try each tier in turn and stop at the first match:
1. Trivial / one-line / greeting → fast
2. Single-pass technical or analytical question → thinking
3. Pure long-form writing deliverable → ${longFormTier}
4. Multi-stage orchestrated workflow (plan + execute + verify, multiple distinct phases) → ${availableTiers.includes('standard') ? 'standard' : longFormTier}
5. Heavy single-pass reasoning / in-depth synthesis / architecture / proofs → ${availableTiers.includes('deep_thinking') ? 'deep_thinking' : 'thinking'}

Examples:
"hoi" → fast
"what is the capital of France?" → fast
"erkläre mir, wie ein neuronales Netz funktioniert" → thinking
"fix this null pointer in my Java code" → thinking
"compara las arquitecturas de microservicios y monolitos" → thinking
"schrijf een uitgebreid rapport over klimaatverandering" → ${longFormTier}${flowExample}
"investiga a fondo el impacto regulatorio del AI Act y dame un análisis" → ${availableTiers.includes('deep_thinking') ? 'deep_thinking' : 'thinking'}
"prove that the halting problem is undecidable" → ${availableTiers.includes('deep_thinking') ? 'deep_thinking' : 'thinking'}

Follow-ups: the message may start with a line such as "[context: previous tier=thinking]". It names the tier the conversation's previous turn ran on; it is not part of the message. A follow-up that continues the earlier work ("continue", "ga door", "same for Germany", "en nu voor Frankrijk", "make it shorter") keeps that previous tier. Only a clearly different, lighter or heavier request changes it.
"[context: previous tier=${followTier}]\ncontinue" → ${followTier}
"[context: previous tier=${followTier}]\nen nu hetzelfde voor Duitsland, met bronnen" → ${followTier}
"[context: previous tier=thinking]\nthanks, what time is it in Tokyo?" → fast

Hard rules:
- Default to "fast" for anything ambiguous or short, unless a context line says the conversation already runs on a heavier tier and this continues it.
- "standard" is the WORKFLOW tier — only pick it when the user clearly asks the assistant to run multiple distinct phases (plan → do → verify, or research → write → check). When in doubt between standard and any other tier, do NOT pick standard.
- "deep_thinking" is for ONE big careful answer, not for multi-phase work.
- "writer" is for prose deliverables, not for analysis or planning.
- Respond with ONLY the tier name, no punctuation, no explanation.`;
}
