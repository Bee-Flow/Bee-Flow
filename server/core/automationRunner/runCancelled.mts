/** A runner control signal. Step and upstream error messages are user data. */
export class RunCancelledError extends Error {
    constructor() {
        super('Run cancelled');
        this.name = 'RunCancelledError';
    }
}

export function isRunCancelled(error: unknown): boolean {
    return error instanceof RunCancelledError;
}
