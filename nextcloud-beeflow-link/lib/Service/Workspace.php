<?php

declare(strict_types=1);

namespace OCA\BeeflowLink\Service;

use OCA\BeeflowLink\AppInfo\Application;
use OCP\App\IAppManager;
use OCP\IAppConfig;
use OCP\IGroupManager;
use OCP\IURLGenerator;
use OCP\IUser;

final class Workspace {
    public function __construct(
        private IAppConfig $config,
        private IURLGenerator $urls,
        private IGroupManager $groups,
        private IAppManager $apps,
    ) {
    }

    public function address(): string {
        return $this->config->getValueString(Application::APP_ID, 'origin', '');
    }

    public function origin(): ?string {
        return self::validateOrigin($this->address());
    }

    public function issuer(): ?string {
        $parts = parse_url($this->urls->getAbsoluteURL('/'));
        if (!isset($parts['scheme'], $parts['host'])) {
            return null;
        }
        $origin = $parts['scheme'] . '://' . $parts['host']
            . (isset($parts['port']) ? ':' . $parts['port'] : '');
        if (in_array($origin, ['http://localhost:8081', 'http://127.0.0.1:8081'], true)) {
            return $origin;
        }
        return self::validateOrigin($origin);
    }

    private function embeddingEnabled(): bool {
        return $this->config->getValueBool(Application::APP_ID, 'embed', false);
    }

    private function pairedWith(string $target): bool {
        return $target === $this->config->getValueString(Application::APP_ID, 'paired_origin', '');
    }

    // Pilot installations must use Nextcloud's native group restriction.
    public function restricted(): bool {
        $scope = json_decode($this->config->getValueString(Application::APP_ID, 'enabled', ''), true);
        return is_array($scope) && array_is_list($scope) && $scope !== [];
    }

    public function allowed(?IUser $user): bool {
        return $user !== null && $user->isEnabled() && $this->restricted()
            && $this->apps->isEnabledForUser(Application::APP_ID, $user);
    }

    public function canEmbed(): bool {
        $target = $this->origin();
        $issuer = $this->issuer();
        return $this->restricted() && $target !== null && $issuer !== null && $issuer !== $target
            && $this->embeddingEnabled();
    }

    public function isPaired(): bool {
        $target = $this->origin();
        return $target !== null && $this->canEmbed() && $this->pairedWith($target);
    }

    /** Only the administrator's CLI command creates a new signing key. */
    public function pair(): string {
        $target = $this->origin();
        // A fresh install can have an incomplete CLI URL. Only the HTTP
        // request knows the actual issuer, which is checked again on issue().
        if (!$this->restricted()) {
            throw new \RuntimeException('Restrict Bee Flow Workspace to the pilot group before pairing.');
        }
        if ($target === null || !$this->embeddingEnabled() || $target === $this->issuer()) {
            throw new \RuntimeException('Configure an independent workspace origin and enable embedding first.');
        }
        $seed = $this->pairedWith($target) ? $this->readSeed() : null;
        if ($seed === null) {
            $seed = random_bytes(SODIUM_CRYPTO_SIGN_SEEDBYTES);
            $this->config->setValueString(Application::APP_ID, 'signing_seed', base64_encode($seed), false, true);
            $this->config->setValueString(Application::APP_ID, 'paired_origin', $target);
        }
        return base64_encode(sodium_crypto_sign_publickey(sodium_crypto_sign_seed_keypair($seed)));
    }

    private function readSeed(): ?string {
        $encoded = $this->config->getValueString(Application::APP_ID, 'signing_seed', '');
        $seed = base64_decode($encoded, true);
        return is_string($seed) && strlen($seed) === SODIUM_CRYPTO_SIGN_SEEDBYTES ? $seed : null;
    }

    /** Sign only a session-derived identity and a one-time challenge. No role is granted here. */
    public function issue(IUser $user, string $challenge): ?array {
        if (!$this->allowed($user) || !$this->isPaired() || !preg_match('/\A[a-f0-9]{64}\z/', $challenge)) {
            return null;
        }
        $seed = $this->readSeed();
        if ($seed === null) {
            return null;
        }
        $now = time();
        $payload = json_encode([
            'iss' => $this->issuer(),
            'aud' => $this->origin(),
            'sub' => $user->getUID(),
            'email' => $user->getEMailAddress(),
            'name' => $user->getDisplayName(),
            // The connector checks membership of the built-in admin group.
            // Delegated administration and the request body cannot confer this flag.
            'nc_admin' => $this->groups->isInGroup($user->getUID(), 'admin'),
            'nonce' => $challenge,
            'iat' => $now,
            'exp' => $now + 30,
        ], JSON_THROW_ON_ERROR);
        $key = sodium_crypto_sign_secretkey(sodium_crypto_sign_seed_keypair($seed));
        $signature = sodium_crypto_sign_detached($payload, $key);
        return ['payload' => base64_encode($payload), 'signature' => base64_encode($signature)];
    }

    private static function validateOrigin(mixed $value): ?string {
        if (!is_string($value) || strlen($value) > 270) {
            return null;
        }

        if ($value === 'http://127.0.0.1:5187' || $value === 'http://127.0.0.1:5187/') {
            return 'http://127.0.0.1:5187';
        }

        $label = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
        if (!preg_match("~\\Ahttps://($label(?:\\.$label)*)(?::([1-9][0-9]{0,4}))?/?\\z~i", $value, $parts)) {
            return null;
        }

        $host = strtolower($parts[1]);
        $port = isset($parts[2]) ? (int) $parts[2] : 443;
        if (strlen($host) > 253 || $port > 65535) {
            return null;
        }

        // Browsers interpret numeric final labels as possible IPv4 literals.
        if (preg_match('~(?:^|\\.)(?:[0-9]+|0x[0-9a-f]*)\\z~i', $host)
            && filter_var($host, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) === false) {
            return null;
        }

        return 'https://' . $host . ($port === 443 ? '' : ':' . $port);
    }
}
