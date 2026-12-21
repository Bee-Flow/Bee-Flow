/** One isolated compilation. No plugins, paths or environment options come from an app. */
import { problem, ProjectError, type StyleInput, type ViteInput } from './project.mts';

async function run() {
    const chunks: Buffer[] = [];
    for await (const part of process.stdin) chunks.push(part);
    const task = JSON.parse(Buffer.concat(chunks).toString('utf8')) as StyleInput | ViteInput;
    if (task.kind === 'style') return (await import('./styles.mts')).compileStyles(task);
    return (await import('./vite.mts')).buildProject(task);
}

try {
    process.stdout.write(JSON.stringify(await run()));
} catch (error) {
    const diagnostic = error instanceof ProjectError ? error.diagnostic : problem('', 'The Studio compiler could not finish. Check the server installation and retry.', 'BF2000');
    process.stdout.write(JSON.stringify({ diagnostics: [diagnostic] }));
}
