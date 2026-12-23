<?php

/** @var array{viewer: string, url: ?string, invalid: bool, frame: bool, needsPairing: bool, session: ?string, full: bool} $_ */

style('beeflow_link', 'workspace');
if ($_['frame']) {
    script('beeflow_link', 'session');
}
?>
<section id="beeflow-workspace" aria-label="Bee Flow" data-full="<?php p($_['full'] ? 'yes' : 'no'); ?>"
    data-viewer="<?php p($_['viewer']); ?>" data-workspace="<?php p($_['url'] ?? ''); ?>" data-session="<?php p($_['session'] ?? ''); ?>">
    <?php if ($_['frame']): ?>
        <noscript>Enable JavaScript to open Bee Flow.</noscript>
    <?php else: ?>
        <div class="workspace-launch">
            <h1>Bee Flow Workspace</h1>
            <?php if ($_['url'] === null): ?>
                <p><?php p($_['invalid']
                    ? 'The configured Bee Flow address is invalid. Contact your Nextcloud administrator.'
                    : 'Ask your Nextcloud administrator to configure the Bee Flow workspace.'); ?></p>
            <?php elseif ($_['needsPairing']): ?>
                <p>Ask your Nextcloud administrator to pair Bee Flow Workspace with this server.</p>
            <?php else: ?>
                <a class="button primary" href="<?php p($_['url']); ?>" target="_blank" rel="noopener noreferrer">Open Bee Flow in a new tab ↗</a>
            <?php endif; ?>
        </div>
    <?php endif; ?>
</section>
