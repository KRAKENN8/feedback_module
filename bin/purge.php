<?php

declare(strict_types=1);

/**
 * CLI-скрипт регламентной очистки устаревших данных модуля обратной связи LIMIS.
 *
 * Выполняет:
 * - Удаление ответов жителей старше retention_days (по умолчанию 180 дней — требование GDPR).
 * - Удаление истёкших одноразовых токенов nonce.
 * - Защиту от параллельного запуска через консультативную блокировку GET_LOCK('limis-feedback-purge', 0).
 *
 * Рекомендуемый запуск: через cron / планировщик задач раз в сутки (например, 03:00).
 */

require __DIR__ . '/../src/bootstrap.php';

try {
    $retentionDays = (int)(cfg()['retention_days'] ?? 180);
    foreach ($argv ?? [] as $arg) {
        if (str_starts_with($arg, '--days=')) {
            $retentionDays = (int)substr($arg, 7);
        }
    }
    if ($retentionDays < 1) {
        fwrite(STDERR, "Invalid retention_days value: must be >= 1.\n");
        exit(1);
    }

    $d = db();
    $lockName = 'limis-feedback-purge';
    $lock = $d->prepare('SELECT GET_LOCK(?, 0)');
    $lock->execute([$lockName]);

    if ((int)$lock->fetchColumn() !== 1) {
        fwrite(STDERR, "A cleanup process is already running.\n");
        exit(1);
    }

    try {
        // Очистка ответов старше retention_days
        $answers = $d->exec("DELETE FROM limis_tagasiside WHERE created_at < DATE_SUB(NOW(), INTERVAL {$retentionDays} DAY)");
        // Очистка истёкших одноразовых токенов
        $nonces = $d->exec('DELETE FROM limis_tagasiside_nonce WHERE expires_at < NOW()');

        printf(
            "Cleanup completed (retention: %d days). Answers: %d; token records: %d.\n",
            $retentionDays,
            $answers ?: 0,
            $nonces ?: 0
        );
    } finally {
        $release = $d->prepare('SELECT RELEASE_LOCK(?)');
        $release->execute([$lockName]);
    }
} catch (Throwable $e) {
    $message = 'Feedback cleanup failed: ' . get_class($e);
    error_log($message . ': ' . $e->getMessage());
    fwrite(STDERR, $message . "\n");
    exit(1);
}
