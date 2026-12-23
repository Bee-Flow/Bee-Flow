<?php

declare(strict_types=1);

namespace OCA\BeeflowLink\Controller;

use OCA\BeeflowLink\AppInfo\Application;
use OCA\BeeflowLink\Service\Workspace;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\JSONResponse;
use OCP\IRequest;
use OCP\IUserSession;

final class SessionController extends Controller {
    public function __construct(
        IRequest $request,
        private IUserSession $session,
        private Workspace $workspace,
    ) {
        parent::__construct(Application::APP_ID, $request);
    }

    #[NoAdminRequired]
    public function issue(string $challenge): JSONResponse {
        $headers = ['Cache-Control' => 'no-store, private'];
        $user = $this->session->getUser();
        if ($user === null || !$user->isEnabled()) {
            return new JSONResponse(['error' => 'sign_in_required'], 401, $headers);
        }
        if (!filter_var($user->getEMailAddress(), FILTER_VALIDATE_EMAIL)) {
            return new JSONResponse(['error' => 'missing_email'], 422, $headers);
        }
        $proof = $this->workspace->issue($user, $challenge);
        if ($proof === null) {
            return new JSONResponse(['error' => 'pairing_unavailable'], 403, $headers);
        }
        return new JSONResponse($proof, 200, $headers);
    }
}
