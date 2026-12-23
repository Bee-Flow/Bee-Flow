<?php

declare(strict_types=1);

namespace OCA\BeeflowLink\Controller;

use OCA\BeeflowLink\AppInfo\Application;
use OCA\BeeflowLink\Service\Workspace;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\ContentSecurityPolicy;
use OCP\AppFramework\Http\TemplateResponse;
use OCP\IRequest;
use OCP\IUserSession;
use OCP\IURLGenerator;

final class PageController extends Controller {
    public function __construct(
        IRequest $request,
        private Workspace $workspace,
        private IUserSession $session,
        private IURLGenerator $urls,
    ) {
        parent::__construct(Application::APP_ID, $request);
    }

    #[NoAdminRequired]
    #[NoCSRFRequired]
    public function index(bool $full = false): TemplateResponse {
        $origin = $this->workspace->allowed($this->session->getUser()) ? $this->workspace->origin() : null;
        $frame = $origin !== null && $this->workspace->isPaired();
        $url = $origin === null ? null : $origin . '/';
        $response = new TemplateResponse(Application::APP_ID, 'workspace', [
            'url' => $url,
            'invalid' => $this->workspace->address() !== '' && $origin === null,
            'frame' => $frame,
            'viewer' => $this->session->getUser()?->getUID() ?? '',
            'needsPairing' => !$frame && $this->workspace->canEmbed(),
            'full' => $full && $frame,
            'session' => $frame ? $this->urls->linkToRoute('beeflow_link.session.issue') : null,
        ], $full && $frame ? TemplateResponse::RENDER_AS_BASE : TemplateResponse::RENDER_AS_USER);
        if ($frame) {
            $policy = new ContentSecurityPolicy();
            $policy->addAllowedFrameDomain($origin);
            $response->setContentSecurityPolicy($policy);
        }
        $response->addHeader('Cache-Control', 'private, no-store');
        return $response;
    }
}
