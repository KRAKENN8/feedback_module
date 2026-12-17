<?php

declare(strict_types=1);

/**
 * Аутентификация и проверка ролей для административного интерфейса tagasiside.
 *
 * Поддерживает два режима работы:
 * - 'limis': штатный режим интеграции, где роль считывается из сессии пользователя LIMIS.
 * - 'standalone': автономный режим с аутентификацией по паролю из конфигурации.
 */
final class AdminAuth
{
    /** @var string Основная привилегированная роль LIMIS с доступом к статистике */
    public const ROLE_PEAKASUTAJA = 'Peakasutaja';

    /**
     * Получить активную роль из текущей сессии.
     * Проверяет ключи из конфигурации 'session_role_keys' (по умолчанию
     * $_SESSION['active_role'], $_SESSION['role'], $_SESSION['user_role'])
     * а также $_SESSION['user']['role'].
     *
     * @return string|null Имя активной роли либо null, если пользователь не авторизован
     */
    public static function getActiveRole(): ?string
    {
        $configuredKeys = cfg()['session_role_keys'] ?? ['active_role', 'role', 'user_role'];
        $role = null;

        if (is_array($configuredKeys)) {
            foreach ($configuredKeys as $key) {
                if (is_string($key) && isset($_SESSION[$key])) {
                    $role = $_SESSION[$key];
                    break;
                }
            }
        }

        if ($role === null && isset($_SESSION['user']) && is_array($_SESSION['user']) && isset($_SESSION['user']['role'])) {
            $role = $_SESSION['user']['role'];
        }

        if (is_string($role) && trim($role) !== '') {
            return trim($role);
        }

        return null;
    }

    /**
     * Проверка, обладает ли текущая сессия правами Peakasutaja (или ролью из 'admin_roles').
     * Проверка выполняется регистронезависимо ('peakasutaja', 'Peakasutaja', 'PEAKASUTAJA'),
     * а также поддерживает составные идентификаторы формата 'peakasutaja:...'.
     *
     * @return bool true, если активная роль разрешена для админ-панели
     */
    public static function isPeakasutaja(): bool
    {
        $role = self::getActiveRole();
        if ($role === null) {
            return false;
        }

        $allowedRoles = cfg()['admin_roles'] ?? [self::ROLE_PEAKASUTAJA];
        if (!is_array($allowedRoles) || $allowedRoles === []) {
            $allowedRoles = [self::ROLE_PEAKASUTAJA];
        }

        foreach ($allowedRoles as $allowed) {
            if (!is_string($allowed) || trim($allowed) === '') {
                continue;
            }
            $needle = trim($allowed);
            if (strcasecmp($role, $needle) === 0 || stripos($role, $needle . ':') === 0) {
                return true;
            }
        }

        return false;
    }

    /**
     * Проверка, авторизован ли пользователь (присутствует ли любая роль в сессии).
     *
     * @return bool
     */
    public static function isAuthenticated(): bool
    {
        return self::getActiveRole() !== null;
    }

    /**
     * Режим аутентификации:
     * - 'standalone' (по умолчанию): автономный режим с отдельным паролем (admin_hash)
     * - 'limis': штатный режим LIMIS (проверка роли в существующей сессии LIMIS)
     *
     * @return string 'standalone' или 'limis'
     */
    public static function getAuthMode(): string
    {
        $mode = cfg()['auth_mode'] ?? 'standalone';
        return in_array($mode, ['limis', 'standalone'], true) ? $mode : 'standalone';
    }

    /**
     * Проверяет, работает ли панель в штатном режиме интеграции с сессией LIMIS.
     *
     * @return bool
     */
    public static function isLimisMode(): bool
    {
        return self::getAuthMode() === 'limis';
    }

    /**
     * Установить роль в сессию (для автономного входа и тестирования).
     *
     * @param string $role
     * @return void
     */
    public static function setSessionRole(string $role): void
    {
        $_SESSION['role'] = $role;
        $_SESSION['active_role'] = $role;
    }

    /**
     * Сбросить роль в автономной сессии.
     *
     * @return void
     */
    public static function logout(): void
    {
        unset($_SESSION['role'], $_SESSION['active_role'], $_SESSION['user'], $_SESSION['user_role']);
    }
}
