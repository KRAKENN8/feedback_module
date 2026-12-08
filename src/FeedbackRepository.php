<?php

declare(strict_types=1);

/**
 * Репозиторий агрегирования, фильтрации и экспорта отзывов жителей.
 *
 * Изолирует SQL-запросы, вычисление распределений и защиту CSV от контроллера админки.
 */
final class FeedbackRepository
{
    /** @var array<int, int> Разрешённые периоды фильтрации в днях */
    public const ALLOWED_DAYS = [7, 30, 90, 180];

    /** @var array<int, string> Столбцы экспорта CSV в фиксированном порядке */
    public const CSV_COLUMNS = [
        'id',
        'created_at',
        'lang',
        'purpose',
        'completed',
        'ease_rating',
        'difficulty',
        'comment',
        'page_group',
    ];

    /** @var int Максимальное количество комментариев, отображаемых на одной странице дашборда */
    public const COMMENTS_DISPLAY_LIMIT = 100;

    /**
     * Защита ячейки CSV от формульных инъекций (CSV Formula Injection).
     * Экранирует лидирующие '=', '+', '-', '@', '\t', '\r' одинарным апострофом.
     *
     * @param mixed $value Исходное значение столбца
     * @return mixed Безопасное значение для записи в CSV
     */
    public static function sanitizeCsvCell(mixed $value): mixed
    {
        if ($value !== null && preg_match('/^[=+\-@\t\r]/', (string)$value)) {
            return "'" . $value;
        }
        return $value;
    }

    /**
     * Формирует безопасное SQL-условие WHERE и список параметров для подготовленных запросов.
     *
     * @param int    $days      Период в днях (7, 30, 90, 180)
     * @param string $lang      Язык отзыва ('', 'et', 'ru')
     * @param string $pageGroup Категория страницы ('' или значение из ENUMS['page_group'])
     * @return array{where: string, params: array<int, string>}
     */
    public static function buildFilterClause(int $days, string $lang = '', string $pageGroup = ''): array
    {
        $safeDays = in_array($days, self::ALLOWED_DAYS, true) ? $days : 30;
        $clauses = ["created_at >= DATE_SUB(NOW(), INTERVAL {$safeDays} DAY)"];
        $params = [];

        if (in_array($lang, ENUMS['lang'], true)) {
            $clauses[] = 'lang = ?';
            $params[] = $lang;
        }

        if ($pageGroup !== '' && in_array($pageGroup, ENUMS['page_group'], true)) {
            $clauses[] = 'page_group = ?';
            $params[] = $pageGroup;
        }

        return [
            'where' => implode(' AND ', $clauses),
            'params' => $params,
        ];
    }

    /**
     * Загружает сводные метрики, распределения и последние комментарии для панели администратора.
     *
     * @param PDO    $pdo       Активное соединение PDO
     * @param int    $days      Период в днях
     * @param string $lang      Фильтр по языку
     * @param string $pageGroup Фильтр по разделу портала
     * @return array{
     *     total: int,
     *     avg: ?string,
     *     completed: array<string, int>,
     *     ease_rating: array<string, int>,
     *     difficulty: array<string, int>,
     *     purpose: array<string, int>,
     *     page_group: array<string, int>,
     *     comments: array<int, array<string, mixed>>,
     *     commentsTotal: int
     * }
     */
    public static function getDashboardSummary(PDO $pdo, int $days, string $lang = '', string $pageGroup = ''): array
    {
        $filter = self::buildFilterClause($days, $lang, $pageGroup);
        $where = $filter['where'];
        $params = $filter['params'];

        $query = static function (string $sql) use ($pdo, $params): PDOStatement {
            $stmt = $pdo->prepare($sql);
            $stmt->execute($params);
            return $stmt;
        };

        $total = (int)$query("SELECT COUNT(*) FROM limis_tagasiside WHERE {$where}")->fetchColumn();
        $avgRaw = $query("SELECT ROUND(AVG(ease_rating), 2) FROM limis_tagasiside WHERE {$where}")->fetchColumn();
        $avg = $avgRaw !== false && $avgRaw !== null ? (string)$avgRaw : null;

        $distribution = static function (string $column) use ($query, $where): array {
            $rows = $query(
                "SELECT {$column} AS k, COUNT(*) AS n FROM limis_tagasiside WHERE {$where} AND {$column} IS NOT NULL GROUP BY {$column} ORDER BY n DESC"
            )->fetchAll(PDO::FETCH_KEY_PAIR);

            $normalized = [];
            foreach ($rows as $key => $count) {
                $normalized[(string)$key] = (int)$count;
            }
            return $normalized;
        };

        // Оценки удобства всегда отображаем в естественном порядке шкалы 1..5
        $easeRatings = [];
        if ($total > 0) {
            $rawEase = $distribution('ease_rating');
            foreach (['1', '2', '3', '4', '5'] as $score) {
                $easeRatings[$score] = $rawEase[$score] ?? 0;
            }
        }

        $commentsTotal = (int)$query(
            "SELECT COUNT(*) FROM limis_tagasiside WHERE {$where} AND comment IS NOT NULL"
        )->fetchColumn();

        $limit = self::COMMENTS_DISPLAY_LIMIT;
        $comments = $query(
            "SELECT created_at, lang, ease_rating, page_group, comment FROM limis_tagasiside WHERE {$where} AND comment IS NOT NULL ORDER BY id DESC LIMIT {$limit}"
        )->fetchAll(PDO::FETCH_ASSOC);

        return [
            'total' => $total,
            'avg' => $avg,
            'completed' => $distribution('completed'),
            'ease_rating' => $easeRatings,
            'difficulty' => $distribution('difficulty'),
            'purpose' => $distribution('purpose'),
            'page_group' => $distribution('page_group'),
            'comments' => $comments,
            'commentsTotal' => $commentsTotal,
        ];
    }

    /**
     * Потоково выгружает отфильтрованные отзывы в CSV (UTF-8 BOM, разделитель ';').
     *
     * @param PDO           $pdo       Активное соединение PDO
     * @param int           $days      Период в днях
     * @param string        $lang      Фильтр по языку
     * @param string        $pageGroup Фильтр по разделу
     * @param resource|null $stream    Целевой поток вывода (по умолчанию php://output)
     */
    public static function exportCsv(PDO $pdo, int $days, string $lang = '', string $pageGroup = '', $stream = null): void
    {
        $out = $stream ?? fopen('php://output', 'w');
        if ($out === false) {
            return;
        }

        // UTF-8 BOM для корректного открытия в Microsoft Excel
        fwrite($out, "\xEF\xBB\xBF");
        fputcsv($out, self::CSV_COLUMNS, ';', '"', "\\");

        $filter = self::buildFilterClause($days, $lang, $pageGroup);
        $columnsSql = implode(',', self::CSV_COLUMNS);

        try {
            $stmt = $pdo->prepare("SELECT {$columnsSql} FROM limis_tagasiside WHERE {$filter['where']} ORDER BY id DESC");
            $stmt->execute($filter['params']);
            while ($row = $stmt->fetch(PDO::FETCH_NUM)) {
                fputcsv($out, array_map([self::class, 'sanitizeCsvCell'], $row), ';', '"', "\\");
            }
        } catch (Throwable $e) {
            error_log('CSV export database error: ' . $e->getMessage());
        }
    }
}
