/**
 * Canvas edits, the inspector, rename and settings all write the same row.
 * Only one request may be in flight. A flush waits until the newest edit
 * has reached the server too. An unsuccessful write stays available to
 * retry, with any newer fields taking precedence.
 */
type Patch = Record<string, unknown>;
type Write = (patch: Patch) => Promise<void>;

export default class DraftQueue {
    private staged: Patch | null = null;
    private active: Promise<void> | null = null;

    get pending() { return this.staged; }
    get dirty() { return !!this.active || !!this.staged; }

    stage(patch: Patch) {
        this.staged = { ...this.staged, ...patch };
    }

    /** Replacing a draft is only safe if no response can still arrive. */
    discard() {
        if (this.active) return false;
        this.staged = null;
        return true;
    }

    /** Back may leave after a failed save only on explicit consent.
     * Any new edit during the question cancels that consent. */
    async canLeave(flush: () => Promise<unknown>, ask?: () => Promise<unknown>) {
        if (!this.dirty) return true;
        try {
            await flush();
            return !this.dirty;
        } catch {
            const atPrompt = this.pending;
            if (!atPrompt || !ask || !await ask()) return false;
            return this.pending === atPrompt && this.discard();
        }
    }

    flush(write: Write) {
        if (this.active) return this.active;
        if (!this.staged) return Promise.resolve();
        this.active = Promise.resolve().then(() => this.drain(write));
        return this.active;
    }

    private async drain(write: Write) {
        try {
            while (this.staged) {
                const patch = this.staged;
                this.staged = null;
                try {
                    await write(patch);
                } catch (error) {
                    this.staged = { ...patch, ...this.pending };
                    throw error;
                }
            }
        } finally {
            this.active = null;
        }
    }
}
