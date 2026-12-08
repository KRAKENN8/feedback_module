<?php

declare(strict_types=1);

/**
 * CLI-скрипт очистки базы данных от тестовых записей автотестов и seed.
 *
 * Удаляет исключительно записи с явными тестовыми маркерами (LIMIS_TEST_*, [SEED]*, [TEST*),
 * а также истёкшие токены nonce. Для полной очистки тестовой БД используйте --all.
 */

require __DIR__ . '/../src/bootstrap.php';

try {
    $pdo = db();

    $cleanAll = in_array('--all', $argv ?? [], true) || in_array('-a', $argv ?? [], true);

    if ($cleanAll) {
        // Полная очистка таблицы отзывов (только для изолированной тестовой БД)
        $stmt = $pdo->prepare('DELETE FROM limis_tagasiside');
        $stmt->execute();
        $deletedRows = $stmt->rowCount();
    } else {
        // Безопасная выборочная очистка записей только с явными тестовыми маркерами
        $stmt = $pdo->prepare("
            DELETE FROM limis_tagasiside
            WHERE comment LIKE 'LIMIS_TEST_%'
               OR comment LIKE '[SEED]%'
               OR comment LIKE '[TEST%'
        ");
        $stmt->execute();
        $deletedRows = $stmt->rowCount();
    }

    // Очистка истёкших токенов nonce
    $stmtNonce = $pdo->prepare('DELETE FROM limis_tagasiside_nonce WHERE expires_at < NOW()');
    $stmtNonce->execute();
    $deletedNonces = $stmtNonce->rowCount();

    echo "Успешно удалено тестовых записей: {$deletedRows}, очищено nonce-токенов: {$deletedNonces}.\n";
} catch (Throwable $e) {
    echo "Ошибка очистки тестовых записей: " . $e->getMessage() . "\n";
    exit(1);
}
