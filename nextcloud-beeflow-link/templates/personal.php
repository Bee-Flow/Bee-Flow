<?php
/** @var array{available: bool, native: bool, save: string} $_ */
if (!$_['available'] && !$_['native']) {
    return;
}
?>
<section id="beeflow-workspace-personal" class="section">
    <h2>Bee Flow Workspace</h2>
    <form method="post" action="<?php p($_['save']); ?>">
        <input type="hidden" name="requesttoken" value="<?php p(\OCP\Server::get(\OC\Security\CSRF\CsrfTokenManager::class)->getToken()->getEncryptedValue()); ?>">
        <input class="checkbox" id="beeflow-workspace-panel" type="checkbox" name="native" value="1" <?php if ($_['native']) { echo 'checked'; } ?>>
        <label for="beeflow-workspace-panel">Use Bee Flow Workspace in the OneSpace side panel</label>
        <p>Only your account changes. Reload open OneSpace tabs after saving. Clear this setting to return to the original connector.</p>
        <button type="submit" class="primary">Save</button>
    </form>
</section>
