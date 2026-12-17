/**
 * Встраиваемый виджет обратной связи жителей для системы LIMIS.
 *
 * Возможности:
 * - Автономная работа без внешних зависимостей (чистый JS/CSS).
 * - Изоляция стилей через Shadow DOM (`#limis-feedback-root`) для защиты от CSS принимающего сайта.
 * - Позиционирование в левом нижнем углу (без пересечения со штатным виджетом `? Abi` справа внизу).
 * - Определение языка: URL (?lang=ru|et) -> localStorage('language') -> data-lang -> <html> lang -> 'et'.
 * - Автоотслеживание смены <html lang> (MutationObserver) и синхронизация с ключом 'language' в localStorage LIMIS.
 * - Умное автоприглашение: показ после 45 секунд и 2 уникальных страниц (настраиваемо).
 * - Подавление показа на 30 дней после закрытия/отправки и блокировка при критических операциях.
 * - Доступность WCAG/EN 301 549: aria-modal, ловушка фокуса Tab, inert для фона, закрытие по Escape.
 * - Публичный JavaScript API: window.LimisFeedback (setCritical, setPage, setLanguage, getLanguage).
 */
(() => {
    const S = document.currentScript;
    const D = S ? S.dataset : {};
    const base = S && S.src ? S.src.replace(/widget\.js.*$/, '') : '';

    const ls = {
        get: k => {
            try {
                return localStorage.getItem(k);
            } catch (e) {
                return null;
            }
        },
        set: (k, v) => {
            try {
                localStorage.setItem(k, v);
            } catch (e) {}
        }
    };

    const resolveLang = () => {
        // 1. URL search param ?lang=ru or ?lang=et (matches LIMIS: https://limis.narva.ee/start/main.php?lang=ru)
        try {
            const urlLang = new URL(location.href).searchParams.get('lang');
            const cleanUrlLang = urlLang ? urlLang.trim().toLowerCase() : '';
            if (cleanUrlLang === 'ru' || cleanUrlLang === 'et') {
                return { lang: cleanUrlLang, explicit: true };
            }
        } catch (e) {}

        // 2. LIMIS localStorage field 'language' ('ru' or 'et')
        const storedLang = (ls.get('language') || '').trim().toLowerCase();
        if (storedLang === 'ru' || storedLang === 'et') {
            return { lang: storedLang, explicit: false };
        }

        // 3. Explicit data-lang on script tag if specified ('ru' or 'et')
        const dataLang = (D && D.lang ? D.lang : '').trim().toLowerCase();
        if (dataLang === 'ru' || dataLang === 'et') {
            return { lang: dataLang, explicit: false };
        }

        // 4. HTML document language (<html lang="ru">)
        const docLang = ((document.documentElement && document.documentElement.lang) || '').trim().toLowerCase();
        if (docLang.startsWith('ru')) {
            return { lang: 'ru', explicit: false };
        }

        return { lang: 'et', explicit: false };
    };

    const resolvedLang = resolveLang();
    let currentLang = resolvedLang.lang;
    // Persist to LIMIS localStorage only when explicitly provided via URL or not yet set
    const existingStoredLang = (ls.get('language') || '').trim().toLowerCase();
    if (resolvedLang.explicit || (existingStoredLang !== 'ru' && existingStoredLang !== 'et')) {
        ls.set('language', currentLang);
    }

    let ru = currentLang === 'ru';
    const t = a => a[ru ? 1 : 0];
    const intSetting = (value, fallback, min) => {
        if (typeof value !== 'string' || value.trim() === '') return fallback;
        const n = Number(value);
        return Number.isSafeInteger(n) && n >= min ? n : fallback;
    };
    const inviteAfterMs = intSetting(D.inviteAfterSeconds, 45, 0) * 1000;
    const inviteMinPages = intSetting(D.inviteMinPages, 2, 1);

    const Q = [
        {
            k: 'purpose',
            r: 1,
            q: ['Mis eesmärgil külastasite LIMIS-t?', 'С какой целью вы посетили LIMIS?'],
            o: [
                ['eservices', 'E-taotlused', 'Электронные заявления'],
                ['procurement', 'Hanked ja enampakkumised', 'Информация об аукционах и закупках'],
                ['property', 'Linnavara', 'Муниципальное имущество'],
                ['account', 'Isiklik konto', 'Личный кабинет'],
                ['appointment', 'Vastuvõtule registreerimine', 'Запись на приём'],
                ['other', 'Muu', 'Другое']
            ]
        },
        {
            k: 'completed',
            r: 1,
            q: ['Kas leidsite vajaliku teabe või saite soovitud toimingu tehtud?', 'Удалось ли вам найти нужную информацию или выполнить необходимое действие?'],
            o: [
                ['yes', 'Jah', 'Да'],
                ['partial', 'Osaliselt', 'Частично'],
                ['no', 'Ei', 'Нет'],
                ['none', 'Konkreetne eesmärk puudus', 'Не было конкретной цели']
            ]
        },
        {
            k: 'ease_rating',
            r: 1,
            n: 1,
            q: ['Kui lihtne oli LIMIS-t kasutada?', 'Насколько удобно было пользоваться LIMIS?'],
            o: [
                [1, 'Väga keeruline', 'Очень неудобно'],
                [2, 'Keeruline', 'Неудобно'],
                [3, 'Rahuldav', 'Удовлетворительно'],
                [4, 'Lihtne', 'Удобно'],
                [5, 'Väga lihtne', 'Очень удобно']
            ]
        },
        {
            k: 'difficulty',
            q: ['Mis valmistas kõige rohkem raskusi?', 'Что вызвало наибольшие затруднения?'],
            o: [
                ['search', 'Vajaliku teabe otsimine', 'Поиск нужной информации'],
                ['application', 'Taotluse täitmine', 'Заполнение заявления'],
                ['ui', 'Arusaamatu liides', 'Непонятный интерфейс'],
                ['mobile', 'Sait mobiilseadmes', 'Работа сайта на мобильном устройстве'],
                ['speed', 'Saidi kiirus', 'Скорость работы сайта'],
                ['none', 'Raskusi ei olnud', 'Ничего не вызвало затруднений'],
                ['other', 'Muu', 'Другое']
            ]
        }
    ];

    const X = {
        btn: ['Hinda LIMIS-t', 'Оценить LIMIS'],
        h: ['Aita muuta LIMIS paremaks!', 'Помогите сделать LIMIS лучше!'],
        sub: ['Osalemine on vabatahtlik, vastamine võtab umbes minuti.', 'Участие добровольное, заполнение занимает около минуты.'],
        c: ['Mida võiksime parandada?', 'Что нам следует улучшить?'],
        count: ['{count} / {max} tähemärki', '{count} / {max} символов'],
        w: ['Ärge märkige nimesid, isikukoode, kontaktandmeid ega konkreetsete asjade andmeid.', 'Не указывайте имена, личные коды, контактные данные или сведения о конкретных делах.'],
        send: ['Saada tagasiside', 'Отправить отзыв'],
        no: ['Mitte praegu', 'Не сейчас'],
        ok: ['Täname tagasiside eest!', 'Спасибо за ваш отзыв!'],
        req: ['Palun vastake kohustuslikele küsimustele.', 'Пожалуйста, ответьте на обязательные вопросы.'],
        er: ['Saatmine ebaõnnestus, proovige hiljem.', 'Не удалось отправить, попробуйте позже.'],
        rate: ['Liiga palju saatmisi, proovige hiljem.', 'Слишком много отправок, попробуйте позже.'],
        dup: ['Vastus on juba saadetud või seanss aegunud, proovige uuesti.', 'Отзыв уже отправлен или сессия устарела, попробуйте ещё раз.'],
        dlg: ['Tagasiside küsitlus', 'Опрос обратной связи'],
        priv: ['Andmekaitsetingimused', 'Условия защиты данных']
    };

    // Ключи локального хранилища (localStorage)
    const K = 'lf_until'; // Временная метка подавления автоприглашений (на 30 дней)
    const P = 'lf_pages'; // Набор посещённых уникальных страниц
    const M = 'lf_ms';    // Накопленное активное время на страницах в миллисекундах

    // Подавление автоприглашения на 30 дней после отправки или закрытия и сброс таймера
    const sup = () => {
        ls.set(K, String(Date.now() + 30 * 864e5));
        ls.set(M, '0');
    };
    const suppressed = () => +ls.get(K) > Date.now();

    /**
     * Вспомогательный конструктор DOM-элементов.
     */
    const el = (tag, a = {}, kids = []) => {
        const e = document.createElement(tag);
        Object.assign(e, a);
        kids.forEach(k => e.append(k));
        return e;
    };

    let crit = D.critical === '1';
    let open = false;
    let inv = null;
    let invTitle = null;
    let invOpenBtn = null;
    let invDismissBtn = null;
    let last = null;
    let inertNodes = [];

    /**
     * Переводит фоновые элементы страницы в состояние inert при открытом модальном окне,
     * предотвращая взаимодействие и чтение фонового контента ассистивными технологиями.
     */
    const setBackgroundInert = (active, overlay) => {
        try {
            if (active) {
                inertNodes = [];
                if (document.body && document.body.children) {
                    for (const child of document.body.children) {
                        if (child !== overlay && child.tagName !== 'SCRIPT' && !child.inert) {
                            child.inert = true;
                            inertNodes.push(child);
                        }
                    }
                }
            } else {
                for (const node of inertNodes) {
                    node.inert = false;
                }
                inertNodes = [];
            }
        } catch (e) {}
    };

    const host = el('div', { id: 'limis-feedback-root', lang: currentLang });
    const root = typeof host.attachShadow === 'function' ? host.attachShadow({ mode: 'open' }) : host;
    const getActiveEl = () => (root !== host && root.activeElement) ? root.activeElement : document.activeElement;

    if (root !== host) {
        const existingCss = typeof document.querySelector === 'function'
            ? document.querySelector('link[rel="stylesheet"][href*="widget.css"]')
            : null;
        const cssHref = (existingCss && typeof existingCss.getAttribute === 'function' && existingCss.getAttribute('href'))
            || (base + 'widget.css');
        root.append(el('link', { rel: 'stylesheet', href: cssHref }));
    }

    const btn = el('button', {
        className: 'lf-btn',
        type: 'button',
        textContent: t(X.btn)
    });
    btn.onclick = () => show();
    root.append(btn);

    const mountHost = () => {
        if (!host.parentElement && document.body) {
            document.body.append(host);
        }
    };
    if (document.body) {
        mountHost();
    } else if (typeof document.addEventListener === 'function') {
        document.addEventListener('DOMContentLoaded', mountHost, { once: true });
    }

    function hideInv() {
        if (inv) {
            inv.remove();
        }
        inv = null;
        invTitle = null;
        invOpenBtn = null;
        invDismissBtn = null;
    }

    let escListener = null;

    function close() {
        if (!open) return;
        if (escListener) {
            if (typeof removeEventListener === 'function') {
                try {
                    removeEventListener('keydown', escListener, true);
                } catch (e) {}
            }
            escListener = null;
        }
        btn.inert = false;
        setBackgroundInert(false);
        root.querySelector('.lf-ov')?.remove();
        open = false;
        sup();
        const inRoot = last && last !== host && typeof root.contains === 'function' && root.contains(last);
        const inBody = last && last !== host && document.body && typeof document.body.contains === 'function' && document.body.contains(last);
        const target = (inRoot || inBody) ? last : btn;
        target?.focus();
    }

    function show() {
        if (open) return;
        open = true;
        hideInv();
        last = getActiveEl();

        const ov = el('div', { className: 'lf-ov' });
        ov.onclick = e => {
            if (e.target === ov) close();
        };

        const m = el('form', { className: 'lf-m', noValidate: true, lang: currentLang });
        m.tabIndex = -1;
        m.setAttribute('role', 'dialog');
        m.setAttribute('aria-modal', 'true');
        m.setAttribute('aria-label', t(X.dlg));
        m.setAttribute('aria-describedby', 'lf-sub');

        const h = el('h2', { id: 'lf-h', textContent: t(X.h) });
        h.tabIndex = -1;
        const sub = el('p', { id: 'lf-sub', textContent: t(X.sub) });
        m.append(h, sub);

        Q.forEach(q => {
            const f = el('fieldset', q.n ? { className: 'lf-scale' } : {});
            if (q.r) {
                f.setAttribute('aria-required', 'true');
            }
            const lg = el('legend', { textContent: t(q.q) });
            if (q.r) {
                const reqMark = el('span', { className: 'lf-req', textContent: ' *' });
                reqMark.setAttribute('aria-hidden', 'true');
                lg.append(reqMark);
            }
            f.append(lg);

            q.o.forEach(o => {
                const i = el('input', {
                    type: 'radio',
                    name: q.k,
                    value: o[0],
                    required: !!q.r
                });
                f.append(el('label', q.n ? { className: 'lf-scale-option' } : {}, [
                    i,
                    ' ' + (q.n ? o[0] + ' – ' : '') + (ru ? o[2] : o[1])
                ]));
            });
            m.append(f);
        });

        const cf = el('fieldset');
        const ta = el('textarea', { id: 'lf-c', maxLength: 500 });
        const cl = el('label', {
            htmlFor: 'lf-c',
            textContent: t(X.c),
            className: 'lf-comment-label'
        });
        const wr = el('p', {
            textContent: t(X.w),
            className: 'lf-warning'
        });
        wr.id = 'lf-w';
        const counter = el('p', { id: 'lf-count', className: 'lf-count' });
        const limitLive = el('span', { className: 'lf-sr-only' });
        limitLive.setAttribute('aria-live', 'polite');
        limitLive.setAttribute('aria-atomic', 'true');
        let lastLimitAnnounced = -1;
        const updateCounter = () => {
            const len = [...ta.value].length;
            const formatted = t(X.count)
                .replace('{count}', String(len))
                .replace('{max}', String(ta.maxLength));
            counter.textContent = formatted;
            if (len >= 450 && (len === 500 || Math.abs(len - lastLimitAnnounced) >= 25)) {
                lastLimitAnnounced = len;
                limitLive.textContent = formatted;
            } else if (len < 450 && lastLimitAnnounced !== -1) {
                lastLimitAnnounced = -1;
                limitLive.textContent = '';
            }
        };
        updateCounter();
        ta.setAttribute('aria-describedby', 'lf-w lf-count');
        ta.addEventListener('input', updateCounter);
        cf.append(cl, wr, ta, counter, limitLive);
        m.append(cf);

        const hp = el('input', {
            type: 'text',
            name: 'website',
            tabIndex: -1,
            autocomplete: 'off',
            className: 'lf-hp'
        });
        hp.setAttribute('aria-hidden', 'true');
        m.append(hp);

        const er = el('div', { className: 'lf-err' });
        er.setAttribute('role', 'alert');
        er.setAttribute('aria-atomic', 'true');
        m.append(er);

        const createErrorIcon = () => {
            if (typeof document.createElementNS !== 'function') {
                return el('span', { className: 'lf-err-icon', textContent: '!' });
            }
            const svgNs = 'http://www.w3.org/2000/svg';
            const iconSvg = document.createElementNS(svgNs, 'svg');
            iconSvg.setAttribute('viewBox', '0 0 20 20');
            iconSvg.setAttribute('width', '18');
            iconSvg.setAttribute('height', '18');
            iconSvg.setAttribute('aria-hidden', 'true');
            iconSvg.setAttribute('class', 'lf-err-icon');
            const path = document.createElementNS(svgNs, 'path');
            path.setAttribute('fill-rule', 'evenodd');
            path.setAttribute('clip-rule', 'evenodd');
            path.setAttribute('fill', 'currentColor');
            path.setAttribute('d', 'M10 18a8 8 0 100-16 8 8 0 000 16zM9 9a1 1 0 012 0v4a1 1 0 11-2 0V9zm1-4a1.25 1.25 0 100 2.5 1.25 1.25 0 000-2.5z');
            iconSvg.appendChild(path);
            return iconSvg;
        };

        const setError = msg => {
            if (!msg) {
                er.replaceChildren();
                er.style.display = 'none';
                return;
            }
            const span = el('span', { textContent: msg });
            er.replaceChildren(createErrorIcon(), span);
            er.style.display = 'flex';
        };

        const sb = el('button', {
            type: 'submit',
            textContent: t(X.send)
        });
        const nb = el('button', {
            type: 'button',
            textContent: t(X.no)
        });
        nb.onclick = () => close();
        const extHint = ru ? ' (откроется в новой вкладке)' : ' (avaneb uues aknas)';
        const priv = el('p', { className: 'lf-priv' });
        const privLink = el('a', {
            href: 'https://www.narva.ee/andmekaitsetingimused',
            target: '_blank',
            rel: 'noopener noreferrer',
            textContent: t(X.priv)
        });
        privLink.setAttribute('aria-label', t(X.priv) + extHint);
        priv.append(privLink);
        m.append(el('div', { className: 'lf-a' }, [sb, nb]), priv);

        let token = '';
        const refreshToken = () => fetch(base + 'token.php', { cache: 'no-store' })
            .then(r => r.json())
            .then(j => {
                token = j && typeof j.token === 'string' ? j.token : '';
                return token;
            })
            .catch(() => '');
        let tokenPromise = refreshToken();

        m.onsubmit = async e => {
            e.preventDefault();
            if (sb.disabled) return;
            const v = k => (m.querySelector(`input[name=${k}]:checked`) || {}).value;

            if (!v('purpose') || !v('completed') || !v('ease_rating')) {
                setError(t(X.req));
                const missingKey = !v('purpose') ? 'purpose' : (!v('completed') ? 'completed' : 'ease_rating');
                const firstMissing = m.querySelector(`input[name=${missingKey}]`);
                if (firstMissing && typeof firstMissing.focus === 'function') {
                    firstMissing.focus();
                }
                return;
            }

            sb.disabled = true;
            setError('');

            if (!token && tokenPromise) {
                await tokenPromise;
                if (!open) return;
            }

            const body = {
                token,
                lang: currentLang,
                purpose: v('purpose'),
                completed: v('completed'),
                ease_rating: +v('ease_rating'),
                difficulty: v('difficulty') || null,
                comment: [...ta.value].slice(0, 500).join('') || null,
                page_group: D.page || null,
                website: hp.value
            };

            try {
                const r = await fetch(base + 'submit.php', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(body)
                });
                if (!open) return;

                if (r.ok) {
                    sup();
                    m.removeAttribute('aria-describedby');
                    const thanks = el('h2', { id: 'lf-h', textContent: t(X.ok) });
                    thanks.setAttribute('role', 'status');
                    const ok = el('button', {
                        type: 'button',
                        className: 'lf-primary',
                        textContent: 'OK',
                        onclick: () => close()
                    });
                    ok.setAttribute('aria-describedby', 'lf-h');
                    m.replaceChildren(
                        thanks,
                        el('div', { className: 'lf-a lf-success-actions' }, [ok])
                    );
                    ok.focus();
                } else if (r.status === 429) {
                    setError(t(X.rate));
                } else {
                    setError(r.status === 409 ? t(X.dup) : t(X.er));
                    token = '';
                    tokenPromise = refreshToken();
                    sb.disabled = false;
                }
            } catch (x) {
                if (!open) return;
                setError(t(X.er));
                if (!token) {
                    tokenPromise = refreshToken();
                }
                sb.disabled = false;
            }
        };

        const isEscape = e => e && (e.key === 'Escape' || e.key === 'Esc' || e.keyCode === 27);

        const handleModalKeydown = e => {
            if (isEscape(e)) {
                if (typeof e.preventDefault === 'function') e.preventDefault();
                if (typeof e.stopPropagation === 'function') e.stopPropagation();
                close();
                return;
            }
            if (e && e.key === 'Tab') {
                const f = [...m.querySelectorAll('input:not([tabindex="-1"]),textarea,button:not(:disabled),a[href]')];
                if (!f.length) return;
                const a = f[0];
                const z = f[f.length - 1];
                const activeEl = getActiveEl();

                if (e.shiftKey && (activeEl === a || activeEl === h)) {
                    e.preventDefault();
                    z.focus();
                } else if (!e.shiftKey && activeEl === z) {
                    e.preventDefault();
                    a.focus();
                }
            }
        };

        escListener = e => {
            if (isEscape(e)) {
                if (typeof e.preventDefault === 'function') e.preventDefault();
                if (typeof e.stopPropagation === 'function') e.stopPropagation();
                close();
            }
        };

        m.onkeydown = handleModalKeydown;
        if (typeof addEventListener === 'function') {
            try {
                addEventListener('keydown', escListener, true);
            } catch (e) {}
        }

        ov.append(m);
        root.append(ov);
        btn.inert = true;
        setBackgroundInert(true, host);
        h.focus();
    }

    let pages;
    try {
        const storedPages = JSON.parse(ls.get(P) || '[]');
        pages = new Set(Array.isArray(storedPages) ? storedPages.filter(page => typeof page === 'string') : []);
    } catch (e) {
        pages = new Set();
    }

    const addPage = key => {
        if (typeof key !== 'string' || !key.trim()) return;
        const clean = key.trim().slice(0, 200);
        if (!pages.has(clean) && pages.size >= 50) return;
        pages.add(clean);
        ls.set(P, JSON.stringify([...pages]));
    };

    const page = D.pageKey || new URL(location.href).searchParams.get('p') || location.pathname;
    addPage(page);

    // Автоприглашение: две разные страницы и 45 секунд активности, если оно не подавлено и нет важной операции.
    setInterval(() => {
        if (document.hidden || suppressed()) return;
        const ms = (+ls.get(M) || 0) + 1000;
        ls.set(M, String(ms));

        if (!inv && !open && !crit && pages.size >= inviteMinPages && ms >= inviteAfterMs) {
            inv = el('div', { className: 'lf-inv', lang: currentLang });
            inv.setAttribute('role', 'region');
            inv.setAttribute('aria-labelledby', 'lf-inv-title');

            invOpenBtn = el('button', {
                type: 'button',
                textContent: t(X.btn),
                onclick: () => show()
            });
            invDismissBtn = el('button', {
                type: 'button',
                textContent: t(X.no),
                onclick: () => {
                    hideInv();
                    sup();
                },
                className: 'lf-inv-dismiss'
            });
            invTitle = el('p', {
                id: 'lf-inv-title',
                textContent: t(X.h),
                className: 'lf-inv-title'
            });

            inv.append(invTitle, invOpenBtn, invDismissBtn);
            if (host.parentElement || document.body) {
                mountHost();
                root.append(inv);
            }
        }
    }, 1000);

    // API интеграции: событие window 'limis-feedback:critical' или LimisFeedback.setCritical(bool)
    const set = b => {
        crit = !!b;
        if (crit) {
            hideInv();
        }
    };
    const setLang = l => {
        const normalized = String(l || '').trim().toLowerCase();
        if (normalized === 'ru' || normalized === 'et') {
            currentLang = normalized;
            ru = currentLang === 'ru';
            ls.set('language', currentLang);
            host.lang = currentLang;
            if (btn) {
                btn.textContent = t(X.btn);
            }
            if (inv) {
                inv.lang = currentLang;
                if (invTitle) invTitle.textContent = t(X.h);
                if (invOpenBtn) invOpenBtn.textContent = t(X.btn);
                if (invDismissBtn) invDismissBtn.textContent = t(X.no);
            }
        }
    };
    window.LimisFeedback = {
        setCritical: set,
        setPage: addPage,
        setLanguage: setLang,
        getLanguage: () => currentLang
    };
    addEventListener('limis-feedback:critical', e => {
        const detail = e && e.detail;
        set(typeof detail === 'boolean' ? detail : (detail && detail.active));
    });
    const onLanguageEvent = e => {
        const detail = e && e.detail;
        setLang(typeof detail === 'string' ? detail : (detail && (detail.lang || detail.language)));
    };
    addEventListener('limis-feedback:lang', onLanguageEvent);
    addEventListener('limis-feedback:language', onLanguageEvent);
    addEventListener('limis-feedback:page', e => {
        const detail = e && e.detail;
        addPage(typeof detail === 'string' ? detail : (detail && (detail.page || detail.pageKey)));
    });

    if (typeof MutationObserver === 'function' && document.documentElement) {
        try {
            const langObserver = new MutationObserver(() => {
                const docLang = (document.documentElement.lang || '').trim().toLowerCase();
                if (docLang.startsWith('ru')) {
                    setLang('ru');
                } else if (docLang.startsWith('et')) {
                    setLang('et');
                }
            });
            langObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
        } catch (e) {}
    }
})();
