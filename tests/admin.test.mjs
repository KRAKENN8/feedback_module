/**
 * Тесты безопасности и функциональности панели администратора (tagasiside.php).
 *
 * Проверяют:
 * - Защиту от CSV Formula Injection в FeedbackRepository::sanitizeCsvCell.
 * - Ограничение доступа неавторизованным пользователям (403 Forbidden).
 * - Авторизацию по паролю в standalone-режиме и защиту от CSRF.
 * - Проверку роли Peakasutaja и режима limis в AdminAuth / tagasiside.php.
 */

import assert from 'node:assert/strict';
import { execFileSync, execSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const baseUrl = (process.env.LIMIS_TEST_BASE_URL || 'http://localhost:8080').replace(/\/+$/, '');
const adminUrl = `${baseUrl}/admin/tagasiside.php`;
const phpBin = process.env.PHP_BINARY || process.env.PHP_BIN || 'php';

function extractCsrfAndCookie(html, headers) {
    const match = html.match(/name="csrf"\s+value="([^"]+)"/i) || html.match(/value="([^"]+)"\s+name="csrf"/i);
    const csrf = match ? match[1] : '';
    const cookieHeader = headers.get('set-cookie') || '';
    const sessionMatch = cookieHeader.match(/PHPSESSID=([^;]+)/);
    const cookie = sessionMatch ? `PHPSESSID=${sessionMatch[1]}` : '';
    return { csrf, cookie };
}

test('FeedbackRepository::sanitizeCsvCell escapes dangerous leading characters', () => {
    const phpCode = `
        require 'src/FeedbackRepository.php';
        $cases = [
            ['=SUM(1+2)', "'=SUM(1+2)"],
            ['+12345', "'+12345"],
            ['-5+2', "'-5+2"],
            ['@SUM', "'@SUM"],
            ["\\tcmd", "'\\tcmd"],
            ["\\rcmd", "'\\rcmd"],
            ['Hea teenus', 'Hea teenus'],
            ['Отличный сервис!', 'Отличный сервис!'],
            ['12345', '12345'],
            [null, null],
        ];
        foreach ($cases as [$in, $exp]) {
            assert(FeedbackRepository::sanitizeCsvCell($in) === $exp);
        }
        echo 'OK';
    `;
    const result = execFileSync(phpBin, ['-r', phpCode], { encoding: 'utf8' });
    assert.match(result, /OK/);
});

test('unauthenticated request to CSV export is rejected with 403 Forbidden', async () => {
    const response = await fetch(`${adminUrl}?csv=1`);

    assert.equal(response.status, 403);
    const body = await response.text();
    assert.equal(body.trim(), 'Forbidden');
});

test('unauthenticated access to admin dashboard shows the login form and hides metrics', async () => {
    const response = await fetch(adminUrl);

    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') || '', /text\/html/i);

    const html = await response.text();
    assert.match(html, /<form[^>]+method=["']post["']/i);
    assert.match(html, /name=["']password["']/i);
    assert.match(html, /name=["']csrf["']/i);

    // Панель статистики и комментарии должны быть скрыты от неавторизованного пользователя
    assert.doesNotMatch(html, /class=["']summary-grid["']/i);
    assert.doesNotMatch(html, /class=["']insights-grid["']/i);
    assert.doesNotMatch(html, /class=["']comment-list["']/i);
});

test('admin login page supports language switching via ui query parameter', async () => {
    const etResponse = await fetch(`${adminUrl}?ui=et`);
    const etHtml = await etResponse.text();
    assert.match(etHtml, /Tere tulemast tagasi/i);
    assert.match(etHtml, /Logi sisse/i);

    const ruResponse = await fetch(`${adminUrl}?ui=ru`);
    const ruHtml = await ruResponse.text();
    assert.match(ruHtml, /С возвращением/i);
    assert.match(ruHtml, /Войти/i);
});

test('login attempt without CSRF token is rejected', async () => {
    const response = await fetch(adminUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'password=wrong-password'
    });

    assert.equal(response.status, 200);
    const html = await response.text();
    // Сессия не должна выдаваться, отображается форма логина
    assert.match(html, /name=["']password["']/i);
    assert.doesNotMatch(html, /class=["']summary-grid["']/i);
});

test('login attempt with invalid password displays an error notification', async () => {
    const initial = await fetch(`${adminUrl}?ui=ru`);
    const initialHtml = await initial.text();
    const { csrf, cookie } = extractCsrfAndCookie(initialHtml, initial.headers);

    assert.ok(csrf, 'CSRF token should be present in login form');

    const response = await fetch(adminUrl, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            ...(cookie ? { Cookie: cookie } : {})
        },
        body: new URLSearchParams({
            csrf,
            password: 'completely-wrong-password-12345'
        }).toString()
    });

    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /Неверный пароль|Parool ei sobinud/i);
    assert.doesNotMatch(html, /class=["']summary-grid["']/i);
});

test('AdminAuth recognizes Peakasutaja case-insensitively, clears user_role on logout, and rejects other roles', () => {
    const phpCode = `
        require 'src/bootstrap.php';
        $roles=['Peakasutaja'=>true,'peakasutaja'=>true,'PEAKASUTAJA'=>true,'peakasutaja:100'=>true,'kasutaja'=>false,'teenistuja'=>false,'kodanik_er:1728'=>false,''=>false];
        foreach($roles as $r=>$exp){$_SESSION['active_role']=$r;assert(AdminAuth::isPeakasutaja()===$exp);}
        unset($_SESSION['active_role']);
        $_SESSION['role']='peakasutaja';
        assert(AdminAuth::isPeakasutaja()===true);
        $_SESSION['user_role']='peakasutaja';
        AdminAuth::logout();
        assert(AdminAuth::getActiveRole()===null);
        echo 'OK';
    `;
    const result = execFileSync(phpBin, ['-r', phpCode], { encoding: 'utf8' });
    assert.match(result, /OK/);
});

test('access to tagasiside.php with active role kasutaja renders 403 Forbidden screen', () => {
    const phpCode = `session_id('testsession123');session_start();$_SESSION['active_role']='kasutaja';session_write_close();$_COOKIE['PHPSESSID']='testsession123';$_GET['ui']='ru';include 'public/admin/tagasiside.php';`;
    const result = execSync(`"${phpBin}" -r "${phpCode}"`, { encoding: 'utf8' });
    assert.match(result, /Требуется роль Главного пользователя/);
    assert.match(result, /kasutaja/);
    assert.match(result, /Обратитесь к главному пользователю/);
});

test('in limis mode unauthenticated access returns 403 without creating session or logout form', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'limis-auth-test-'));
    const cfgPath = join(tempDir, 'config.php');
    writeFileSync(cfgPath, `<?php return ['auth_mode' => 'limis', 'secret' => 'test-secret'];`);
    try {
        const phpCode = `
            register_shutdown_function(static function () {
                echo '|SESS:' . session_status();
            });
            $_GET['ui'] = 'ru';
            include 'public/admin/tagasiside.php';
        `;
        const result = execFileSync(phpBin, ['-r', phpCode], {
            encoding: 'utf8',
            env: { ...process.env, LF_CONFIG: cfgPath }
        });
        assert.match(result, /Требуется роль Главного пользователя/);
        assert.doesNotMatch(result, /name="logout"/i);
        assert.match(result, /\|SESS:1$/); // PHP_SESSION_NONE
    } finally {
        rmSync(tempDir, { recursive: true, force: true });
    }
});

test('authenticated CSV export returns exactly 9 columns without field duplication', () => {
    const phpCode = `session_id('csvtestsession');session_start();$_SESSION['active_role']='peakasutaja';session_write_close();$_COOKIE['PHPSESSID']='csvtestsession';$_GET['csv']='1';include 'public/admin/tagasiside.php';`;
    const result = execSync(`"${phpBin}" -r "${phpCode}"`, { encoding: 'utf8' });
    const lines = result.trim().replace(/^\uFEFF/, '').split('\n').map(l => l.trim()).filter(Boolean);
    assert.ok(lines.length >= 1, 'CSV export should contain at least the header row');
    for (const line of lines) {
        const cols = line.split(';');
        assert.equal(cols.length, 9, `Each CSV row must have exactly 9 columns, got ${cols.length}`);
    }
});

test('FeedbackRepository::buildFilterClause validates days, lang, and page_group safely', () => {
    const phpCode = `
        require 'src/bootstrap.php';
        $all = FeedbackRepository::buildFilterClause(999, 'xx', 'unknown');
        assert($all['where'] === 'created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)');
        assert($all['params'] === []);

        $filtered = FeedbackRepository::buildFilterClause(90, 'ru', 'eservices');
        assert($filtered['where'] === 'created_at >= DATE_SUB(NOW(), INTERVAL 90 DAY) AND lang = ? AND page_group = ?');
        assert($filtered['params'] === ['ru', 'eservices']);
        echo 'OK';
    `;
    const result = execFileSync(phpBin, ['-r', phpCode], { encoding: 'utf8' });
    assert.match(result, /OK/);
});

test('FeedbackValidator strips control chars, handles UTF-8 emojis, and enforces 500 chars', () => {
    const phpCode = `
        require 'src/bootstrap.php';
        $ok = FeedbackValidator::validate([
            'lang' => 'et',
            'purpose' => 'eservices',
            'completed' => 'yes',
            'ease_rating' => 5,
            'difficulty' => '',
            'page_group' => '',
            'comment' => "  Aitäh\\x00! " . str_repeat('😀', 490) . "  ",
        ]);
        assert($ok['ok'] === true);
        assert($ok['data']['difficulty'] === null);
        assert($ok['data']['page_group'] === null);
        assert(preg_match_all('/./us', $ok['data']['comment']) === 497);

        $tooLong = FeedbackValidator::validate([
            'lang' => 'ru',
            'purpose' => 'other',
            'completed' => 'no',
            'ease_rating' => 2,
            'comment' => str_repeat('Я', 501),
        ]);
        assert($tooLong['ok'] === false && $tooLong['error'] === 'too_long');
        echo 'OK';
    `;
    const result = execFileSync(phpBin, ['-r', phpCode], { encoding: 'utf8' });
    assert.match(result, /OK/);
});
