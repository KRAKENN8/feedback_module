<?php
/**
 * Шаблон экрана 403 Forbidden (недостаточно прав, требуется роль Peakasutaja).
 *
 * @var string   $ui                 Язык интерфейса ('et' или 'ru')
 * @var array    $T                  Словарь переводов
 * @var string   $csrf               CSRF-токен сессии
 * @var bool     $isLimis            Флаг штатного режима интеграции с LIMIS
 * @var string   $limisHomeUrl       URL возврата на главную LIMIS
 * @var string   $limisSwitchRoleUrl Опциональный URL смены роли в LIMIS
 * @var string   $activeRole         Текущая активная роль пользователя
 * @var callable $h                  Функция экранирования HTML
 */
?>
<!doctype html>
<html lang="<?= $h($ui) ?>">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <meta name="theme-color" content="#005aa3">
    <title><?= $h($T['forbidden_title']) ?></title>
    <link rel="icon" type="image/x-icon" href="https://limis.narva.ee/failid/png/Vapp_0_2.ico">
    <link rel="stylesheet" href="/admin/tagasiside.css">
</head>
<body class="login-page">
    <main class="login-shell">
        <section class="login-card" aria-labelledby="forbidden-title">
            <div class="login-card-top">
                <p class="eyebrow forbidden-eyebrow"><?= $h($T['forbidden_eyebrow']) ?></p>
                <nav class="language-switch login-language" aria-label="<?= $ui === 'et' ? 'Keelevalik' : 'Выбор языка' ?>">
                    <a href="?ui=et" lang="et" <?= $ui === 'et' ? 'aria-current="page"' : '' ?>>ET</a>
                    <a href="?ui=ru" lang="ru" <?= $ui === 'ru' ? 'aria-current="page"' : '' ?>>RU</a>
                </nav>
            </div>
            <h1 id="forbidden-title" class="forbidden-heading"><?= $h($T['forbidden_heading']) ?></h1>
            <p class="login-intro"><?= $h($T['forbidden_message']) ?></p>

            <div class="alert forbidden-alert">
                <div>
                    <strong><?= $h($T['forbidden_active_role']) ?></strong>
                    <code class="forbidden-role"><?= $h($activeRole) ?></code>
                    <p class="forbidden-alert-note"><?= $h($T['forbidden_contact_lead']) ?></p>
                </div>
            </div>

            <div class="forbidden-actions">
                <?php if (!$isLimis): ?>
                    <form method="post" action="tagasiside.php" class="forbidden-action-form">
                        <input type="hidden" name="csrf" value="<?= $h($csrf) ?>">
                        <input type="hidden" name="ui" value="<?= $h($ui) ?>">
                        <input type="hidden" name="logout" value="1">
                        <button type="submit" class="button button-primary">
                            <?= $h($T['switch_account']) ?>
                        </button>
                    </form>
                <?php elseif ($limisSwitchRoleUrl !== ''): ?>
                    <a href="<?= $h($limisSwitchRoleUrl) ?>" class="button button-primary">
                        <?= $h($T['switch_account']) ?>
                    </a>
                <?php endif; ?>
                <a href="<?= $h($limisHomeUrl) ?>" class="button button-secondary">
                    <?= $h($T['return_home']) ?>
                </a>
            </div>

            <p class="login-note"><?= $h($T['product_footer']) ?></p>
        </section>
        <footer class="login-footer">
            <p>© <?= date('Y') ?> Narva Linnavalitsus · LIMIS</p>
        </footer>
    </main>
</body>
</html>
