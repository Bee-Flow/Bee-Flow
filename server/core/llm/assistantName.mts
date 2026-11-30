/**
 * assistantName.mts: what the product's own assistant is called in a prompt.
 *
 * The screens call it "Bee" and teach `@Bee` (projects/beeMention.mts). A
 * prompt in which the model speaks AS that assistant uses the same name, for
 * itself and for its own earlier turns in a transcript, so what it says about
 * itself matches what the member sees. An agent with a name of its own keeps
 * that name; prompts that talk ABOUT an assistant (graders, classifiers) are
 * not this persona and do not use it.
 *
 * One constant on purpose: there is no setting, per organisation or per
 * instance, that renames the assistant. When one is added, this is the place
 * that reads it.
 *
 * "AI assistant" stays in the sentence. Bee is an AI and says so, and the
 * AI Act disclosure check (compliance/checks/aia/art50-ai-disclosure.js,
 * core/privacy/disclosureClassifier.js) reads that phrase.
 */

/** The assistant's name, as the member sees it. */
export const ASSISTANT_NAME = 'Bee';

/** How a prompt introduces it: `You are ${ASSISTANT_IDENTITY} taking part in …`. */
export const ASSISTANT_IDENTITY = `${ASSISTANT_NAME}, the AI assistant`;
