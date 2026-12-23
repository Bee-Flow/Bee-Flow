<?php

declare(strict_types=1);

namespace OCA\BeeflowLink\Settings;

use OCA\BeeflowLink\AppInfo\Application;
use OCA\BeeflowLink\Service\Workspace;
use OCP\App\IAppManager;
use OCP\AppFramework\Http\TemplateResponse;
use OCP\Config\IUserConfig;
use OCP\IURLGenerator;
use OCP\IUserSession;
use OCP\Settings\ISettings;

final class Personal implements ISettings {
    public function __construct(
        private Workspace $workspace,
        private IAppManager $apps,
        private IUserSession $session,
        private IUserConfig $preferences,
        private IURLGenerator $urls,
    ) {
    }

    public function getForm(): TemplateResponse {
        $user = $this->session->getUser();
        $available = $user && $this->workspace->isPaired()
            && $this->apps->isEnabledForUser('onespace', $user)
            && $this->apps->isEnabledForUser('onespace_beeflow', $user);
        return new TemplateResponse(Application::APP_ID, 'personal', [
            'available' => $available,
            'native' => $user && $this->preferences->getValueString($user->getUID(), Application::APP_ID, 'transport', '') === 'native',
            'save' => $this->urls->linkToRoute('beeflow_link.settings.personal'),
        ], '');
    }

    public function getSection(): string {
        return 'additional';
    }

    public function getPriority(): int {
        return 40;
    }
}
