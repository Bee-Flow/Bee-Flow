/**
 * How an assistant row's turn ended short of a whole answer, on the row the engine renders (ChatMessage). Each one
 * keeps the turn's steps above the answer rather than inside "How I got this answer" (MessageItem/answerFacts.ts).
 */
export interface CutOffFields {
    /** The person stopped this answer while it was being written. */
    stopped?: boolean;
    /** The answer stopped at the model's output length limit (server: `lengthLimited`, SSE `length_limit`). */
    lengthLimited?: boolean;
    /** The turn did its work and then lost its answer: its text is a calm line about the steps (server: the stored
     *  row's `interrupted`, and the `done` of interruptedTurn.endWithCalmLine). */
    interrupted?: boolean;
}
