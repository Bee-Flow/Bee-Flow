<?php
/** @var array{address: ?string, paired: bool, files: bool, save: string} $_ */
?>
<section id="beeflow-workspace-admin" class="section">
    <h2>Bee Flow Workspace</h2>
    <p><?php p($_['address'] ?? 'No valid workspace configured'); ?></p>
    <p><?php p($_['paired'] ? 'Automatic sign-in configured' : 'Automatic sign-in requires server pairing.'); ?></p>
    <form method="post" action="<?php p($_['save']); ?>">
        <input type="hidden" name="requesttoken" value="<?php p(\OCP\Server::get(\OC\Security\CSRF\CsrfTokenManager::class)->getToken()->getEncryptedValue()); ?>">
        <input class="checkbox" id="beeflow-workspace-files" type="checkbox" name="files" value="1" <?php if ($_['files']) { echo 'checked'; } ?>>
        <label for="beeflow-workspace-files">Show “Open in Bee Flow Workspace” in Files</label>
        <p>Users can add up to 20 internal file links to a draft. No file is uploaded or sent automatically.</p>
        <button type="submit" class="primary">Save</button>
    </form>
</section>
