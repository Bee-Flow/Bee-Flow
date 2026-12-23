<?php

declare(strict_types=1);

namespace OCA\BeeflowLink\Settings;

use OCA\BeeflowLink\AppInfo\Application;
use OCA\BeeflowLink\Service\Workspace;
use OCP\AppFramework\Http\TemplateResponse;
use OCP\IAppConfig;
use OCP\IURLGenerator;
use OCP\Settings\ISettings;

final class Admin implements ISettings {
    public function __construct(
        private Workspace $workspace,
        private IAppConfig $config,
        private IURLGenerator $urls,
    ) {
    }

    public function getForm(): TemplateResponse {
        return new TemplateResponse(Application::APP_ID, 'admin', [
            'address' => $this->workspace->origin(),
            'paired' => $this->workspace->isPaired(),
            'files' => $this->config->getValueBool(Application::APP_ID, 'files', false),
            'save' => $this->urls->linkToRoute('beeflow_link.settings.save'),
        ], '');
    }

    public function getSection(): string {
        return 'additional';
    }

    public function getPriority(): int {
        return 40;
    }
}
