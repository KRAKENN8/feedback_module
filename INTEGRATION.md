# Руководство по установке и технической интеграции

В данном документе приведена пошаговая техническая инструкция по развёртыванию, настройке веб-сервера, баз данных, подсистемы кэширования и встраиванию модуля обратной связи в портал электронных услуг LIMIS.

> [!NOTE]
> Смежные аспекты вынесены в специализированные документы:
> - **[COMPLIANCE.md](./COMPLIANCE.md)** — требования нормативных стандартов: защита персональных данных (GDPR), информационная безопасность (E-ITS) и доступность (EN 301 549 / WCAG 2.1 AA).
> - **[ASSUMPTIONS.md](./ASSUMPTIONS.md)** — архитектурные компромиссы, допущения, технические ограничения и матрица разграничения ответственности.

---

## Памятка ведущему разработчику LIMIS (обязательно перед внедрением)

Ниже сведены критические технические решения и проверки на контуре заказчика, без выполнения которых модуль нельзя переводить в промышленную эксплуатацию:

1. **Переведите админку в режим `limis` и проверьте структуру `$_SESSION` на тестовом сервере:**
   - В боевом `config/config.php` обязательно задайте `'auth_mode' => 'limis'` (режим `standalone` предназначен только для локальной отладки).
   - Под реальными учётными записями LIMIS (RIA TARA / ID-kaart / Mobile-ID / Smart-ID с ролями `Peakasutaja`, `teenistuja`, `kodanik_er` и т.п.) проверьте, в каком ключе `$_SESSION` хранится активная роль (публичный скрипт `limis_account.js` использует `active_role`; в `AdminAuth.php` по умолчанию проверяются `active_role`, `role`, `user_role` и `$_SESSION['user']['role']`) и точный строковый идентификатор роли главного администратора (`admin_roles => ['Peakasutaja']`, сравнение без учёта регистра, поддерживается префикс до `:`). При отличиях скорректируйте `session_role_keys` и `admin_roles` в `config/config.php`.
   - Убедитесь, что `/admin/tagasiside.php` использует то же хранилище сессий и cookie-параметры, что и основной LIMIS (при отдельном поддомене настройте `session.cookie_domain`, `Secure`, `SameSite=Lax`). При пустой cookie в режиме `limis` модуль **не вызывает `session_start()`** и сразу отдаёт `403`. При необходимости задайте `'limis_home_url'` и `'limis_switch_role_url'`.
2. **Обязательно заполните `trusted_proxies` точными IP-адресами балансировщика / Nginx:**
   - Функция `client_ip()` (`src/bootstrap.php`) доверяет заголовкам `X-Forwarded-For` и `X-Real-IP` **только при точном совпадении** `$_SERVER['REMOTE_ADDR']` со строкой в массиве `trusted_proxies` (CIDR-маски вроде `/24` не поддерживаются — указывайте конкретные IPv4/IPv6-адреса прокси).
   - Если `trusted_proxies` оставить пустым или указать неверный IP, все жители за прокси будут определяться как один IP самого балансировщика и быстро исчерпают общий лимит **3 отзыва в час** (`HTTP 429`). Reverse proxy при этом должен перезаписывать/очищать внешний заголовок `X-Forwarded-For` от клиента.
3. **Обеспечьте постоянную работу Redis (fail-closed `503`) и учтите ограничения клиента:**
   - При остановке или недоступности Redis эндпоинт `submit.php` намеренно отказывает в приёме всех ответов с кодом **HTTP 503 Service Unavailable**. Настройте службу Redis на автозапуск и мониторинг, а порт `6379` закройте файрволом.
   - Встроенный сокетный клиент `src/RedisClient.php` работает по обычному TCP (RESP) и поддерживает только пароль `AUTH <password>` (без TLS, Redis Cluster/Sentinel и без Redis 6+ ACL `username + password`).
4. **Учитывайте особенности реальных страниц LIMIS при подключении `widget.js`:**
   - **Не передавайте жёсткий статический `data-lang="et"`** на страницах с клиентским переключением языка вроде `/#` (где JS меняет `<html lang>` и `localStorage('language')`): лучше не задавать `data-lang` вовсе или рендерить текущий язык с сервера. На страницах вроде `start/main.php?lang=ru` сервер оставляет `<html lang="et">`, но `widget.js` корректно выставляет русский язык, так как `?lang=` и `localStorage('language')` имеют более высокий приоритет, чем `data-lang` и `<html lang>`.
   - **Правильно задавайте `data-page` и `data-page-key`:** в `data-page` принимаются строго 8 значений из белого списка (`home`, `eservices`, `procurement`, `property`, `account`, `appointment`, `general`, `other` — всё остальное сохраняется как `other`). Если `data-page-key` не указан, клиентский счётчик страниц в `localStorage` опирается **только на `?p=` или `location.pathname`** (остальные GET-параметры вроде `?lang=` или `?tab=` не различаются). Поэтому на многоэкранных PHP-страницах на одном пути (например, `start/main.php?...`) и в SPA-вкладках явно задавайте разный `data-page-key` или вызывайте `window.LimisFeedback?.setPage('...')`.
   - **Критические операции (`data-critical` / `setCritical`):** не размещайте `<script>` на страницах редиректов авторизации (`auth_start.php`, TARA, ID-kaart, Smart-ID, Mobile-ID), подписания и онлайн-оплаты, либо выставляйте `data-critical="1"` / вызывайте `window.LimisFeedback?.setCritical(true)` до окончания/отмены операции (`setCritical(false)`).
   - **Проверка на старый скрипт опроса:** перед включением модуля проверьте закрытые и открытые шаблоны LIMIS на наличие прежнего скрипта обратной связи (например, с ключом `localStorage` `limis_fb_snooze_until`) и отключите его во избежание дублирования кнопок/баннеров.
   - **Отсутствие конфликта с `? Abi`:** кнопка и автоприглашение модуля вынесены в **левый нижний угол** (`left: 16px`) и изолированы в Shadow DOM (`#limis-feedback-root`), чтобы не перекрывать штатный `#support-widget` справа внизу.
5. **Разделение файлов при деплое, запрет доступа к служебным каталогам и проверка TTL сессии:**
   - В webroot LIMIS переносите **только** `public/tagasiside/` и `public/admin/`. Папки `src/`, `config/`, `migrations/001_install.sql` и `bin/purge.php` разместите вне webroot (при нестандартном пути укажите `LF_CONFIG`).
   - **Не перезаписывайте** существующие корневые файлы LIMIS (`index.php`, `site.css`, `robots.txt`, `.htaccess`) и **не выкладывайте** в production стендовые файлы `bin/seed.php`, `bin/clean-tests.php`, `tests/`. Закройте HTTP-доступ к `config/`, `src/`, `migrations/`, `bin/`, `tests/` в конфигурации Nginx/Apache и включите `display_errors = Off`.
   - После выкладки на тестовый сервер LIMIS проверьте, что вызовы `token.php` и `submit.php` (не использующие `session_start()`) не сбивают и не продлевают неожиданно таймер жизни сессии LIMIS (`ttl.js` / `redis_ttl.php`).

---

## 1. Архитектура и схема работы

Модуль спроектирован как полностью автономный встраиваемый сервис без внешних облачных зависимостей.

```
[ Браузер жителя (LIMIS) ]
       │
       ├─ 1. Загрузка widget.css и widget.js (статика)
       ├─ 2. GET /tagasiside/token.php (получение одноразового HMAC-токена)
       ├─ 3. POST /tagasiside/submit.php (отправка ответа в формате JSON)
       │
[ Бэкенд модуля обратной связи ]
       │
       ├─ Проверка rate limiting (Redis 127.0.0.1:6379, атомарный Lua-скрипт)
       ├─ Валидация полей и одноразового nonce (MariaDB limis_tagasiside_nonce)
       ├─ Сохранение ответа (MariaDB limis_tagasiside)
       │
[ Панель администратора ] ─── GET /admin/tagasiside.php
       │
       └─ Проверка роли Peakasutaja в сессии LIMIS ($_SESSION['active_role'])
          и отображение агрегированной аналитики / экспорт CSV
```

1. **Клиентская часть:** скрипт `widget.js` отслеживает навигацию пользователя (по порогам времени и числу страниц), отображает модальный диалог опроса на эстонском или русском языках и синхронизирует состояние с `localStorage`.
2. **Публичный API:** выдаёт одноразовые токены защиты и принимает ответы без создания сессий PHP.
3. **Хранилище:** MariaDB 11 хранит только обезличенные агрегируемые данные; Redis ограничивает частоту отправок (не более 3 ответов в час с источника).
4. **Административная панель:** доступна только уполномоченным сотрудникам с ролью `Peakasutaja`.
5. **Регламентная очистка:** фоновый CLI-скрипт `bin/purge.php` удаляет устаревшие записи по расписанию.

---

## 2. Состав репозитория

| Путь | Назначение |
|---|---|
| `public/tagasiside/widget.js` | Клиентский скрипт опроса (ET/RU), модальное окно, управление фокусом, отправка данных, синхронизация с `localStorage`. |
| `public/tagasiside/widget.css` | Стили виджета в дизайн-системе LIMIS (`:host`, токены `--ee-*` и `--limis-*`), фокусные контуры, адаптивность. |
| `public/tagasiside/token.php` | Выдача одноразового HMAC-токена (`Cache-Control: no-store`). |
| `public/tagasiside/submit.php` | Приём и валидация отзыва, проверка honeypot, токена, rate limiting в Redis и запись в БД. |
| `public/admin/tagasiside.php` | Контроллер панели администратора, фильтры по периодам/языкам, экспорт в CSV. |
| `public/admin/tagasiside-dashboard.view.php` | Шаблон дашборда аналитики и таблицы отзывов. |
| `public/admin/tagasiside-login.view.php` | Экран автономного входа по паролю для локальной разработки (`auth_mode => 'standalone'`). |
| `public/admin/tagasiside-forbidden.view.php` | Экран HTTP 403 Forbidden при нехватке роли `Peakasutaja`. |
| `public/admin/tagasiside.css`, `tagasiside.js` | Стили административной панели, инициализация полос диаграмм и переключатель видимости пароля. |
| `src/AdminAuth.php` | Модуль аутентификации: сквозная сессия LIMIS (`auth_mode => 'limis'`) и автономный режим. |
| `src/FeedbackRepository.php` | Выборка и агрегация метрик дашборда, фильтрация и экспорт в CSV. |
| `src/bootstrap.php` | Инициализация окружения, подключение к БД, Redis-клиент, извлечение IP с учётом прокси. |
| `src/RedisClient.php` | Легковесный сокетный RESP-клиент Redis для атомарного rate limiting без сторонних расширений. |
| `src/FeedbackValidator.php` | Валидатор и нормализатор полей входящего отзыва. |
| `src/i18n/admin.php` | Словари локализации административной панели (ET / RU). |
| `config/config.example.php` | Пример рабочей конфигурации модуля. |
| `migrations/001_install.sql` | Создание таблиц `limis_tagasiside` и `limis_tagasiside_nonce`. |
| `migrations/001_rollback.sql` | Скрипт отката и полного удаления таблиц модуля. |
| `bin/purge.php` | CLI-скрипт регламентной очистки данных (по умолчанию 180 дней). |
| `bin/seed.php` | *(Только стенд)* Генератор синтетических тестовых отзывов для локальной разработки. |
| `bin/clean-tests.php` | *(Только стенд)* Скрипт очистки БД от тестовых и сгенерированных записей. |
| `bin/test.ps1` | Скрипт автоматизированного прогона всех unit- и integration-тестов. |
| `public/index.php`, `site.css` | *(Только локальный стенд)* Демо-страница в стиле LIMIS. **Не копировать в корень production LIMIS.** |
| `TEST_REPORT.md` | Отчёт о выполненных и ожидающих контурной приёмки проверках по ТЗ. |

---

## 3. Системные требования

- **PHP:** версия 8.5+ с включёнными расширениями `pdo_mysql` и `mbstring`.
- **СУБД:** MariaDB 11+ (выделенная база данных с кодировкой `utf8mb4`).
- **Кэширование:** Redis 6+ или 7+ (порт 6379, поддержка команд `EVAL` и `AUTH`).
- **Сетевой протокол:** HTTPS на всех публичных и административных страницах.
- **Веб-сервер:** Apache 2.4+ с поддержкой `.htaccess` (или Nginx с аналогичными правилами маршрутизации).
- **Планировщик задач:** Windows Task Scheduler или Linux cron для вызова `bin/purge.php`.

---

## 4. Развёртывание бэкенда и базы данных

### 4.1. Размещение файлов вне публичного корня (Web Root)

Для исключения утечки служебных файлов размещайте проект так, чтобы корень веб-сервера указывал строго на публичные каталоги модуля (а при встраивании в существующий LIMIS переносите только папки `tagasiside/` и `admin/`, не затрагивая корневые `index.php`, `site.css`, `robots.txt` и `.htaccess` самого LIMIS):

```text
/srv/limis-feedback/              <-- Вне DocumentRoot
  ├── config/
  │   └── config.php              <-- Конфиденциальный файл конфигурации
  ├── src/
  ├── migrations/
  ├── bin/
  │   └── purge.php               <-- Регламентная очистка
  └── public/                     <-- Публичные каталоги модуля для интеграции в webroot LIMIS
      ├── admin/                  <-- Панель администратора (/admin/tagasiside.php)
      └── tagasiside/             <-- Виджет и публичный API (/tagasiside/*)
```

> [!WARNING]
> Файлы `public/index.php`, `public/site.css`, `public/robots.txt`, `.htaccess`, `bin/seed.php`, `bin/clean-tests.php` и `tests/` предназначены только для автономного локального стенда. **Не переносите их поверх существующего корня LIMIS.**

Папки `config/`, `src/`, `migrations/`, `bin/` и `tests/` категорически запрещено отдавать веб-сервером напрямую.

### 4.2. Создание базы данных и применение миграций

1. Создайте отдельную базу данных:
   ```sql
   CREATE DATABASE limis_feedback CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
   ```
2. Примените установочную миграцию:
   ```sh
   mariadb limis_feedback < migrations/001_install.sql
   ```
   Скрипт создаст две таблицы:
   - `limis_tagasiside` — записи отзывов жителей;
   - `limis_tagasiside_nonce` — реестр одноразовых токенов для исключения повторной отправки.

### 4.3. Настройка пользователя MariaDB (принцип Least Privilege)

Для работы приложения создайте отдельного пользователя базы данных без административных и DDL-привилегий:

```sql
-- Отзыв всех глобальных прав
REVOKE ALL PRIVILEGES ON limis_feedback.* FROM 'limis_feedback_app'@'localhost';

-- Выдача только необходимых прав на чтение, запись и консультативные блокировки
GRANT SELECT, INSERT, UPDATE, DELETE, LOCK TABLES ON limis_feedback.* TO 'limis_feedback_app'@'localhost';

FLUSH PRIVILEGES;
```

> [!IMPORTANT]
> Пользователю приложения не требуются и не должны выдаваться права `DROP`, `ALTER`, `CREATE` или доступ к другим базам данных сервера LIMIS.

### 4.4. Создание рабочего файла конфигурации

1. Скопируйте `config/config.example.php` в `config/config.php`:
   ```sh
   cp config/config.example.php config/config.php
   ```
2. Сгенерируйте криптографически стойкий секрет (не менее 32 случайных байт / 64 hex-символов):
   ```sh
   php -r "echo bin2hex(random_bytes(32)), PHP_EOL;"
   ```
3. Заполните параметры в `config/config.php`:
   ```php
   return [
       'dsn'                   => 'mysql:host=127.0.0.1;dbname=limis_feedback;charset=utf8mb4',
       'db_user'               => 'limis_feedback_app',
       'db_pass'               => 'ВашНадежныйПарольБД',
       'secret'                => 'СгенерированнаяHexСтрока64Символа',
       'auth_mode'             => 'limis',       // 'limis' для интеграции с сессией LIMIS, 'standalone' для тестов
       'admin_hash'            => '',            // Используется только в режиме standalone
       'admin_roles'           => ['Peakasutaja'],
       'session_role_keys'     => ['active_role', 'role', 'user_role'],
       'limis_home_url'        => '/',
       'limis_switch_role_url' => '',            // Опциональная ссылка на смену роли в LIMIS
       'retention_days'        => 180,           // Срок хранения детальных ответов в днях
       'trusted_proxies'       => ['127.0.0.1'], // IP-адреса балансировщиков и reverse proxy
       'redis_enabled'         => true,
       'redis_host'            => '127.0.0.1',
       'redis_port'            => 6379,
       'redis_pass'            => null,          // Пароль Redis при наличии
       'redis_timeout'         => 2.0,
   ];
   ```

Если конфигурационный файл размещается по нестандартному пути, задайте переменную окружения `LF_CONFIG` для пула PHP-FPM и заданий планировщика.

### 4.5. Подсистема Rate Limiting в Redis

Ограничение частоты отправок обслуживается через Redis (не более 3 успешно принятых ответов в час с одного источника).
- Ключи формируются как `lf:rate:v2:r:<hmac_ip>`, где IP-адрес маскируется с солью из `secret` и имеет TTL 3600 секунд.
- При отказе или недоступности службы Redis публичный endpoint `submit.php` завершает запрос с **HTTP 503 Service Unavailable** (fail-closed защита от флуда в аварийном режиме), поэтому для службы Redis необходимо настроить автоперезапуск и мониторинг.
- Встроенный сокетный клиент `src/RedisClient.php` не поддерживает TLS, кластеризацию и Redis 6+ ACL вида `username + password` (поддерживается только обычный TCP и пароль `AUTH <password>`). Сетевой доступ к порту `6379` должен быть ограничен локальным интерфейсом или доверенной внутренней подсетью.

### 4.6. Настройки веб-сервера, PHP и reverse proxy для промышленного контура

В конфигурации PHP (`php.ini` / пул PHP-FPM):
- `display_errors = Off` — исключает утечку системной информации и SQL-ошибок посетителям;
- `log_errors = On` — запись ошибок в закрытый системный журнал;
- `error_log = /var/log/php/limis_feedback_error.log` (вне каталога сайта).

В конфигурации Nginx / Apache дополнительно убедитесь, что прямой HTTP-доступ к каталогам `config/`, `src/`, `migrations/`, `bin/`, `tests/` запрещён (если проект случайно размещён внутри общего каталога), например в Nginx:
```nginx
location ~ ^/(config|src|migrations|bin|tests)/ {
    deny all;
    return 403;
}
```

Если бэкенд работает за балансировщиком или reverse proxy:
- внесите **точные IP-адреса** (IPv4/IPv6 без масок `/24`) всех прокси-узлов в массив `'trusted_proxies'` в `config/config.php`;
- настройте прокси так, чтобы клиентский заголовок `X-Forwarded-For` не принимался напрямую от недоверенных клиентов без перезаписи (в `src/bootstrap.php` при доверенном `REMOTE_ADDR` берётся первый IP из `X-Forwarded-For`, а при его отсутствии `X-Real-IP`).

---

## 5. Встраивание виджета на страницы LIMIS

### 5.1. Подключение стилей и скрипта

Для наилучшей производительности подключайте CSS в `<head>` (как предзагрузку — `widget.js` автоматически переиспользует этот же `href` внутри изолированного Shadow DOM) и JavaScript с атрибутом `defer` перед закрывающим тегом `</body>`:

```html
<!-- В блоке <head> страницы (опционально для предзагрузки, поддерживается ?v=...) -->
<link rel="stylesheet" href="/tagasiside/widget.css">

<!-- В нижней части страницы перед </body> -->
<script
  defer
  src="/tagasiside/widget.js"
  data-page="eservices"
  data-page-key="service-catalog"
  data-invite-after-seconds="45"
  data-invite-min-pages="2"></script>
```

Файлы `widget.js`, `widget.css`, `token.php` и `submit.php` должны размещаться в одном каталоге (`/tagasiside/`), так как скрипт автоматически вычисляет адреса API и CSS относительно своего собственного URL.

> [!NOTE]
> Кнопка виджета размещается в **левом нижнем углу** (`left: 16px; bottom: 16px`), а автоприглашение всплывает над ней (`bottom: 72px`), чтобы не пересекаться со штатным виджетом поддержки `? Abi` (`#support-widget`) в правом нижнем углу `start/main.php`. Виджет изолирован в Shadow DOM (`#limis-feedback-root`) и защищён от глобальных стилей Bootstrap / Semantic UI.

### 5.2. Параметры конфигурации виджета (HTML data-атрибуты)

| Атрибут | Значение по умолчанию | Описание |
|---|---|---|
| `data-lang` | `'et'` *(резерв)* | Явно заданный язык тега скрипта (`'et'` или `'ru'`). На страницах с клиентским переключением языка вроде `/#` рекомендуется **не задавать** статически, чтобы не перебивать `<html lang="ru">` до первого сохранения `localStorage('language')`. |
| `data-page` | `''` (`'other'`) | Системная категория раздела для сохранения в БД (`page_group`). Допустимы строго 8 значений из `ENUMS['page_group']` в `src/bootstrap.php`: `home`, `eservices`, `procurement`, `property`, `account`, `appointment`, `general`, `other`. Любые иные значения приводятся к `other`. |
| `data-page-key` | `''` | Уникальный статический идентификатор страницы. Используется **исключительно локально в браузере** (`localStorage` `lf_pages`) для подсчёта числа посещённых страниц и никогда не отправляется на сервер. Если не задан, скрипт берёт только GET-параметр `?p=` или `location.pathname` (иные GET-параметры не учитываются). |
| `data-invite-after-seconds`| `45` | Время активного пребывания на сайте (в секундах) до показа автоматического приглашения (пауза при `document.hidden === true`). |
| `data-invite-min-pages` | `2` | Минимальное число уникальных страниц (`data-page-key`), которое должен посетить пользователь перед показом приглашения. |
| `data-critical` | `0` | Флаг `1` отключает показ автоматического приглашения (используется на формах ввода данных, подаче заявлений, подписании, авторизации, оплате). |

> [!TIP]
> Перед подключением виджета на авторизованных страницах LIMIS проверьте, не загружается ли на них устаревший/черновой скрипт опроса (например, использующий ключ `localStorage` `limis_fb_snooze_until`), и отключите старый скрипт перед включением `/tagasiside/widget.js`.

### 5.3. Дизайн-система и переменные оформления

Виджет использует токены дизайн-системы LIMIS (`:host`), объявленные в [public/tagasiside/widget.css](./public/tagasiside/widget.css) внутри изолированного Shadow DOM `#limis-feedback-root`:

```css
:host {
    all: initial;
    display: block;
    font-family: inherit;
    font-size: 15px;
    line-height: 1.4;
    color: #1b1f24;
    --ee-blue: #005aa3;
    --ee-blue-dark: #003c75;
    --ee-blue-soft: #eaf4ff;
    --ee-ink: #1b1f24;
    --ee-muted: #526578;
    --ee-border: #d7dee8;
    --ee-bg: #f5f7fa;
    --ee-white: #ffffff;
    --ee-focus: #ffcc00;
    --limis-primary: #285f99;
    --limis-primary-hover: #194a79;
    --limis-navy: #18324d;
    --limis-tile: #f3f3f3;
    --limis-tile-border: #eef0f2;
    --limis-control-border: #bfd0e4;
}
```

- **Шапка LIMIS (в админ-панели):** цвет фона `.limis-header` составляет `#24588d` (высота `80px`, без нижней рамки, плоский переключатель `ET | RU` с вертикальным разделителем).
- **Кнопки и акценты виджета:** основной цвет кнопок LIMIS `#285f99` (`#194a79` при наведении), заголовки `#18324d`, карточки вариантов `#f3f3f3` с рамкой `#eef0f2` и контролами `#bfd0e4`, предупреждение о ПДн `#fff9df` / `#e9dfa9`.
- **Типографика и размеры:** виджет в Shadow DOM наследует `font-family: inherit` от страницы LIMIS (`local-fonts.css` / `system-ui` на `/#` или шрифт основного портала); все размеры заданы в `px`, чтобы глобальный `html { font-size: 14px; }` из Semantic UI не искажал пропорции виджета. В админ-панели используется стек `system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Arial, sans-serif`.
- **Фокус клавиатуры:** интерактивные элементы выделяются контуром `outline: 3px solid var(--ee-focus); outline-offset: 3px;`.

### 5.4. Определение и переключение языков

Виджет автоматически согласует язык интерфейса со схемой LIMIS:
1. **Приоритет выбора языка:**
   - Параметр в URL адресной строки: `?lang=et` или `?lang=ru` (при наличии обновляет `localStorage`).
   - Значение в локальном хранилище: `localStorage.getItem('language')` (сохранённый выбор пользователя LIMIS не перезаписывается дефолтным `data-lang`).
   - Атрибут тега скрипта: `data-lang="et"` / `data-lang="ru"` (на страницах с клиентским переключением языка вроде `/#` рекомендуется не задавать статический `data-lang`, чтобы не перебивать `<html lang>` при первом визите).
   - Атрибут документа: `<html lang="ru">`.
   - Значение по умолчанию: `'et'`.
2. **Синхронизация:** при явном переключении через `?lang=`, `LimisFeedback.setLanguage()` или при клиентском изменении атрибута `<html lang>` (`MutationObserver`, как на `/#`) виджет автоматически обновляет `localStorage.setItem('language', lang)`, кнопку и открытое приглашение.

### 5.5. Программный JavaScript API (`window.LimisFeedback`)

Для одностраничных приложений (SPA) и динамических сценариев виджет экспортирует глобальный объект:

```javascript
// Динамическая смена языка интерфейса
window.LimisFeedback?.setLanguage('ru');

// Регистрация виртуального перехода на новую страницу (для подсчёта порога страниц)
window.LimisFeedback?.setPage('application-step-2');

// Управление подавлением приглашения во время ответственных операций
window.LimisFeedback?.setCritical(true);  // Начало заполнения заявления / оплаты
window.LimisFeedback?.setCritical(false); // Завершение операции / отмена
```

Также поддерживаются эквивалентные события DOM (принимается как строковое/булево значение в `detail`, так и объект):
- `window.dispatchEvent(new CustomEvent('limis-feedback:lang', { detail: 'ru' }));` (или `{ detail: { lang: 'ru' } }`)
- `window.dispatchEvent(new CustomEvent('limis-feedback:page', { detail: 'step-2' }));` (или `{ detail: { page: 'step-2' } }`)
- `window.dispatchEvent(new CustomEvent('limis-feedback:critical', { detail: true }));` (или `{ detail: { active: true } }`)

### 5.6. Настройка Reverse Proxy и заголовков CSP

При настройке Content Security Policy (CSP) принимающего сайта добавьте директивы:
- `script-src 'self'` (хост размещения `widget.js`);
- `style-src 'self'` (хост размещения `widget.css`);
- `connect-src 'self'` (эндпоинты `token.php` и `submit.php`).

Рекомендуется размещать модуль под общим доменом сайта через reverse proxy:
```nginx
location /tagasiside/ {
    proxy_pass http://127.0.0.1:8080/tagasiside/;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

---

## 6. Интеграция панели администратора с сессиями LIMIS

### 6.1. Принцип работы и права доступа

Доступ к странице `/admin/tagasiside.php` и выгрузке CSV разрешён только пользователям с ролью **`Peakasutaja`**.

Проверка прав централизована в компоненте `src/AdminAuth.php`:
- При значении `'auth_mode' => 'limis'` в `config.php` модуль не отображает форму логина, не создаёт анонимную сессию при отсутствии сессионной cookie, не удаляет родительскую сессию LIMIS кнопкой выхода и инспектирует текущую сессию PHP, запущенную приложением LIMIS.
- Проверяются сессионные переменные (список настраивается в `session_role_keys`):
  - `$_SESSION['active_role']` (штатный ключ LIMIS);
  - `$_SESSION['role']`, `$_SESSION['user_role']`, `$_SESSION['user']['role']`.
- Сопоставление роли выполняется регистронезависимо (`peakasutaja`, `Peakasutaja`), а также поддерживает префиксы (например, `peakasutaja:100`).

### 6.2. Поведение при отказе в доступе (HTTP 403 Forbidden)

Если пользователь авторизован в LIMIS под другой ролью (например, обычный служащий `teenistuja` или гражданин `kodanik_er`):
- Сервер отдаёт статус **HTTP 403 Forbidden**;
- Отображается информационный экран `tagasiside-forbidden.view.php` с сообщением о нехватке роли `Peakasutaja` и текущей активной ролью;
- Аналитические данные и форма экспорта CSV полностью скрыты.

### 6.3. Настройка междоменных cookie сессии

Если панель администратора размещается на отдельном поддомене (например, `tagasiside.narva.ee` при основном портале `limis.narva.ee`), в `php.ini` или перед стартом сессии LIMIS задайте общую область видимости:

```ini
session.cookie_domain = ".narva.ee"
session.cookie_path = "/"
session.cookie_secure = 1
session.cookie_httponly = 1
session.cookie_samesite = "Lax"
```

---

## 7. Регламентная очистка устаревших данных (`bin/purge.php`)

CLI-скрипт `bin/purge.php` предназначен для регулярного автоматического удаления:
- ответов старше 180 дней из таблицы `limis_tagasiside`;
- истёкших технических одноразовых токенов из таблицы `limis_tagasiside_nonce`.

Скрипт использует консультативную блокировку MariaDB (`GET_LOCK`), предотвращая одновременный запуск нескольких копий задачи. При успешном завершении возвращает код `$LASTEXITCODE == 0`.

### 7.1. Настройка в Windows Task Scheduler

1. Откройте **Task Scheduler → Create Task**.
2. **General:** укажите запуск от имени выделенной сервисной учётной записи (независимо от входа в систему).
3. **Triggers:** создайте ежедневное расписание (например, в 03:00 ночи).
4. **Actions:**
   - **Program/script:** `C:\Program Files\PHP\php.exe`
   - **Add arguments:** `C:\srv\limis-feedback\bin\purge.php`
   - **Start in:** `C:\srv\limis-feedback`
5. Для записи вывода в журнал настройте перенаправление в Arguments через `cmd.exe`:
   ```text
   /d /s /c ""C:\Program Files\PHP\php.exe" "C:\srv\limis-feedback\bin\purge.php" >> "C:\ProgramData\LimisFeedback\logs\purge.log" 2>&1"
   ```

### 7.2. Настройка в Linux cron

Добавьте задание в системный crontab пользователя приложения:

```cron
0 3 * * * /usr/bin/php /srv/limis-feedback/bin/purge.php >> /var/log/limis-feedback-purge.log 2>&1
```

---

## 8. Проверка работоспособности и тестирование

### 8.1. Автоматический запуск тестов (`bin/test.ps1`)

Под Windows запуск полного тестового набора выполняется одной командой:

```powershell
powershell -ExecutionPolicy Bypass -File bin/test.ps1
```

Скрипт автоматически выполняет:
1. Линтинг и проверку синтаксиса всех PHP-файлов (`php -l`).
2. Проверку доступности Redis.
3. 27 unit-тестов виджета и 2 теста Redis-клиента (`tests/widget.test.mjs`, `tests/redis.test.mjs`).
4. Подъём изолированного PHP-сервера и прогон 22 интеграционных и unit-проверок API, валидатора, репозитория и безопасности админки (`tests/api.test.mjs`, `tests/admin.test.mjs`).

### 8.2. Управление записью в тестовую базу (`LIMIS_TEST_ALLOW_WRITE`)

По умолчанию тесты не вносят изменений в MariaDB. Для тестирования сквозной вставки в изолированную тестовую базу:

```powershell
$env:LIMIS_TEST_ALLOW_WRITE = "1"
powershell -ExecutionPolicy Bypass -File bin/test.ps1
Remove-Item Env:\LIMIS_TEST_ALLOW_WRITE
```

Для ручной очистки тестовых данных в любой момент:
```powershell
powershell -ExecutionPolicy Bypass -File bin/test.ps1 -Clean
# или напрямую через PHP:
php bin/clean-tests.php
```

### 8.3. Пошаговый чек-лист технической приёмки

1. Запрос `GET /tagasiside/token.php` возвращает HTTP 200, JSON `{token: "..."}` и заголовок `Cache-Control: no-store`.
2. Запрос `GET /tagasiside/submit.php` отклоняется со статусом `405 Method Not Allowed`.
3. Отправка корректного отзыва через виджет возвращает `200 OK` и сохраняет запись в MariaDB.
4. За балансировщиком/прокси (`trusted_proxies`) два разных пользователя не разделяют общий лимит, а превышение 3 ответов за час с одного IP блокируется со статусом `429 Too Many Requests`.
5. При остановленной службе Redis эндпоинт отправки возвращает `503 Service Unavailable`.
6. Обращение к `/admin/tagasiside.php` без сессии или без роли `Peakasutaja` в режиме `limis` блокируется с `HTTP 403 Forbidden` (без формы пароля и без создания новой сессии).
7. Вызовы `token.php` и `submit.php` не сбивают и не нарушают механизм TTL активной сессии LIMIS (`ttl.js` / `redis_ttl.php`).
8. На страницах LIMIS отсутствует прежний конкурирующий виджет (ключ `limis_fb_snooze_until`), а кнопка модуля в левом нижнем углу не конфликтует с `#support-widget` (`? Abi`).
9. Запуск `php bin/purge.php` завершается с кодом `0` и выводит количество очищенных строк.

---

## 9. Процедура полного отката (Rollback)

В случае необходимости полного удаления таблиц модуля:

```sh
mariadb limis_feedback < migrations/001_rollback.sql
```

> [!CAUTION]
> Скрипт `001_rollback.sql` безвозвратно удаляет таблицы `limis_tagasiside` и `limis_tagasiside_nonce`. Перед запуском убедитесь в наличии резервной копии.

---

## 10. Описание структуры таблиц базы данных

### 10.1. Таблица `limis_tagasiside` (основные отзывы)

Кодировка: `utf8mb4`, движок: `InnoDB`, срок хранения: `retention_days` (по умолчанию 180 дней).

| Столбец | Тип и ограничения | Допустимые значения / Назначение |
|---|---|---|
| `id` | `INT UNSIGNED AUTO_INCREMENT PRIMARY KEY` | Уникальный номер ответа. |
| `created_at` | `DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP` | Дата и время сохранения ответа (индексируется). |
| `lang` | `ENUM('et','ru') NOT NULL` | Язык интерфейса, на котором заполнен опрос. |
| `purpose` | `ENUM('eservices','procurement','property','account','appointment','other') NOT NULL` | Цель посещения LIMIS (Вопрос 1). |
| `completed` | `ENUM('yes','partial','no','none') NOT NULL` | Удалось ли достичь цели (Вопрос 2). |
| `ease_rating` | `TINYINT UNSIGNED NOT NULL` (`CHECK (ease_rating BETWEEN 1 AND 5)`) | Оценка удобства от 1 до 5 (Вопрос 3). |
| `difficulty` | `ENUM('search','application','ui','mobile','speed','none','other') NULL` | Что вызвало затруднения (Вопрос 4, необязательный). |
| `comment` | `VARCHAR(500) NULL` | Текстовый комментарий до 500 символов (Вопрос 5, необязательный). |
| `page_group` | `ENUM('home','eservices','procurement','property','account','appointment','general','other') NULL` | Предопределённая категория публичного раздела (без URL и параметров). |

Индексы: `idx_created (created_at)`, `idx_created_lang (created_at, lang)`.

### 10.2. Таблица `limis_tagasiside_nonce` (защита от повторной отправки)

| Столбец | Тип и ограничения | Назначение |
|---|---|---|
| `nonce` | `CHAR(32) PRIMARY KEY` | 32-символьный hex-идентификатор одноразового токена. |
| `expires_at` | `DATETIME NOT NULL` | Время истечения окна действия токена (`NOW() + 2 HOUR`), индексируется для очистки в `bin/purge.php`. |
