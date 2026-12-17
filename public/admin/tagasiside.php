<?php

declare(strict_types=1);

/**
 * Панель администрирования отзывов LIMIS.
 *
 * Обеспечивает:
 * - Проверку прав доступа: исключительно для роли Peakasutaja.
 * - Поддержку режимов авторизации: штатный LIMIS (существующая сессия) и автономный (standalone по паролю).
 * - Фильтрацию данных по периоду (7, 30, 90, 180 дней), языку отзыва и разделу портала.
 * - Расчёт метрик и распределений через FeedbackRepository.
 * - Защищённый экспорт в CSV (экранирование формул, разделитель ';', UTF-8 с BOM).
 */

require __DIR__ . '/../../src/bootstrap.php';

$isLimis = AdminAuth::isLimisMode();
$isSecure = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
    || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https');

if (session_status() === PHP_SESSION_NONE) {
    if ($isLimis) {
        // В режиме LIMIS подключаемся только к уже существующей сессии,
        // не создавая пустые анонимные сессии и не переопределяя параметры cookie LIMIS.
        if (!empty($_COOKIE[session_name()])) {
            session_start();
        }
    } else {
        session_set_cookie_params([
            'httponly' => true,
            'samesite' => 'Strict',
            'secure' => $isSecure,
        ]);
        session_start();
    }
}

$sessionActive = session_status() === PHP_SESSION_ACTIVE;
$ui = $_GET['ui'] ?? ($sessionActive ? ($_SESSION['ui'] ?? 'et') : 'et');
$ui = in_array($ui, ['et', 'ru'], true) ? $ui : 'et';
if ($sessionActive) {
    $_SESSION['ui'] = $ui;
}

$translations = require __DIR__ . '/../../src/i18n/admin.php';
$T = $translations[$ui];

/**
 * Безопасное экранирование строк для вывода в HTML.
 */
$h = static fn($s): string => htmlspecialchars((string)$s, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
$csrf = $sessionActive ? ($_SESSION['csrf'] ??= bin2hex(random_bytes(16))) : '';

$limisHomeUrl = (string)(cfg()['limis_home_url'] ?? '/');
$limisSwitchRoleUrl = (string)(cfg()['limis_switch_role_url'] ?? '');

// Выход из автономной сессии (только в режиме standalone)
if (!$isLimis && isset($_POST['logout']) && $csrf !== '' && hash_equals($csrf, (string)($_POST['csrf'] ?? ''))) {
    $logoutUi = $ui;
    AdminAuth::logout();
    session_destroy();
    header('Location: tagasiside.php?ui=' . $logoutUi);
    exit;
}

// Авторизация администратора по паролю с базовой защитой от перебора (в режиме standalone)
$loginRateLimited = false;
if (!$isLimis && isset($_POST['password'])) {
    $now = time();
    $windowSeconds = 900;
    $maxAttempts = 5;
    $attempts = array_values(array_filter(
        is_array($_SESSION['lf_login_failures'] ?? null) ? $_SESSION['lf_login_failures'] : [],
        static fn($ts): bool => is_int($ts) && ($now - $ts) < $windowSeconds
    ));

    if (count($attempts) >= $maxAttempts) {
        $loginRateLimited = true;
        $err = true;
    } elseif (
        $csrf !== ''
        && hash_equals($csrf, (string)($_POST['csrf'] ?? ''))
        && !empty(cfg()['admin_hash'])
        && password_verify((string)$_POST['password'], (string)cfg()['admin_hash'])
    ) {
        unset($_SESSION['lf_login_failures']);
        session_regenerate_id(true);
        AdminAuth::setSessionRole(AdminAuth::ROLE_PEAKASUTAJA);
        $_SESSION['csrf'] = bin2hex(random_bytes(16));
        header('Location: tagasiside.php?ui=' . $ui);
        exit;
    } else {
        $attempts[] = $now;
        $_SESSION['lf_login_failures'] = $attempts;
        $err = true;
    }
}

// Безопасные заголовки для защиты от MIME-sniffing и Clickjacking
header('X-Content-Type-Options: nosniff');
header('X-Frame-Options: SAMEORIGIN');

// Проверка прав на сервере: доступ разрешён исключительно роли Peakasutaja
if (!AdminAuth::isPeakasutaja()) {
    if (isset($_GET['csv'])) {
        http_response_code(403);
        exit('Forbidden');
    }

    // Если пользователь авторизован под другой ролью либо включён штатный режим LIMIS — отдаём 403 Forbidden
    if (AdminAuth::isAuthenticated() || $isLimis) {
        http_response_code(403);
        $activeRole = AdminAuth::getActiveRole() ?? $T['role_missing'];
        require __DIR__ . '/tagasiside-forbidden.view.php';
        exit;
    }

    $loginError = isset($err);
    require __DIR__ . '/tagasiside-login.view.php';
    exit;
}

// Параметры фильтрации: период, язык ответа и категория страницы
$days = (int)($_GET['days'] ?? 30);
if (!in_array($days, FeedbackRepository::ALLOWED_DAYS, true)) {
    $days = 30;
}

$lang = in_array($_GET['lang'] ?? '', ENUMS['lang'], true) ? (string)$_GET['lang'] : '';
$pageGroup = in_array($_GET['page_group'] ?? '', ENUMS['page_group'], true) ? (string)$_GET['page_group'] : '';

// Экспорт отзывов в формате CSV
if (isset($_GET['csv'])) {
    header('Content-Type: text/csv; charset=utf-8');
    header('Content-Disposition: attachment; filename=tagasiside.csv');

    try {
        FeedbackRepository::exportCsv(db(), $days, $lang, $pageGroup);
    } catch (Throwable $e) {
        // Если соединение с БД недоступно, всё равно формируем корректный заголовок CSV
        error_log('CSV export connection error: ' . $e->getMessage());
        $out = fopen('php://output', 'w');
        if ($out !== false) {
            fwrite($out, "\xEF\xBB\xBF");
            fputcsv($out, FeedbackRepository::CSV_COLUMNS, ';', '"', "\\");
        }
    }
    exit;
}

$summary = FeedbackRepository::getDashboardSummary(db(), $days, $lang, $pageGroup);
$tot = $summary['total'];
$avg = $summary['avg'];
$comments = $summary['comments'];
$commentsTotal = $summary['commentsTotal'];

/**
 * Генератор горизонтальных полос статистики для дашборда.
 */
$bars = static function (array $d, int $t, string $type) use ($h, $T): string {
    $o = '';
    foreach ($d as $k => $n) {
        $p = $t ? round($n * 100 / $t) : 0;
        $label = $T[$type . '_values'][$k] ?? (string)$k;
        $o .= '<li class="bar-row"><span class="bar-label">' . $h($label) . '</span>'
            . '<span class="bar-track"><i data-percent="' . $p . '" aria-hidden="true"></i></span>'
            . '<b class="bar-value">' . (int)$n . ' (' . $p . '%)</b></li>';
    }
    return $o ? '<ul class="bar-list">' . $o . '</ul>' : '<p class="empty-state">' . $h($T['no_responses']) . '</p>';
};

require __DIR__ . '/tagasiside-dashboard.view.php';
