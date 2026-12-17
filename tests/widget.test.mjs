/**
 * Модульные тесты JavaScript виджета обратной связи (widget.js).
 *
 * Проверяют:
 * - Иерархию определения ключа страницы (data-page-key -> ?p= -> pathname).
 * - Восстановление и устойчивость к недоступности localStorage.
 * - Логику автоприглашения (таймер 45 сек, 2 уникальные страницы, подавление при скрытом документе).
 * - Блокировку приглашений при критических операциях (data-critical="1" / LimisFeedback.setCritical).
 * - Подавление показа на 30 дней после закрытия/отправки.
 * - Доступность диалога: role="dialog", aria-modal, inert для фона, ловушку клавиши Tab, закрытие по Escape.
 * - Определение и динамическое переключение языка, синхронизацию с ключом 'language' в localStorage LIMIS.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const widgetSource = readFileSync(new URL('../public/tagasiside/widget.js', import.meta.url), 'utf8');

class FakeElement {
    constructor(tagName = 'div', attrs = {}) {
        this.tagName = tagName.toUpperCase();
        this.className = attrs.className || '';
        this.type = attrs.type || '';
        this.name = attrs.name || '';
        this.id = attrs.id || '';
        this.lang = attrs.lang || '';
        this.rel = attrs.rel || '';
        this.href = attrs.href || '';
        this.textContent = attrs.textContent || '';
        this.value = attrs.value !== undefined ? String(attrs.value) : '';
        this.checked = !!attrs.checked;
        this.maxLength = attrs.maxLength;
        this.disabled = !!attrs.disabled;
        this.tabIndex = attrs.tabIndex !== undefined ? attrs.tabIndex : 0;
        this.style = {};
        this.children = [];
        this.shadowRoot = null;
        this.host = null;
        this.activeElement = null;
        this.parentElement = null;
        this.ownerDocument = null;
        this.attributes = new Map();
        this.listeners = new Map();
        this.onclick = null;
        this.onkeydown = null;
        this.onsubmit = null;
    }

    append(...kids) {
        for (const k of kids) {
            if (typeof k === 'string') {
                this.textContent += k;
            } else if (k instanceof FakeElement) {
                k.parentElement = this;
                k.ownerDocument = this.ownerDocument;
                this.children.push(k);
            }
        }
    }

    appendChild(child) {
        this.append(child);
        return child;
    }

    replaceChildren(...kids) {
        for (const child of this.children) {
            child.parentElement = null;
        }
        this.children = [];
        this.textContent = '';
        this.append(...kids);
    }

    setAttribute(name, value) {
        this.attributes.set(name, String(value));
    }

    getAttribute(name) {
        return this.attributes.get(name) || null;
    }

    removeAttribute(name) {
        this.attributes.delete(name);
    }

    attachShadow() {
        const sr = new FakeElement('#shadow-root');
        sr.ownerDocument = this.ownerDocument;
        sr.host = this;
        this.shadowRoot = sr;
        return sr;
    }

    contains(target) {
        if (target === this) return true;
        if (this.shadowRoot && this.shadowRoot.contains(target)) return true;
        return this.children.some(child => child.contains(target));
    }

    addEventListener(event, fn) {
        if (!this.listeners.has(event)) this.listeners.set(event, []);
        this.listeners.get(event).push(fn);
    }

    remove() {
        if (this.parentElement) {
            const idx = this.parentElement.children.indexOf(this);
            if (idx !== -1) {
                this.parentElement.children.splice(idx, 1);
            }
            this.parentElement = null;
        }
    }

    focus() {
        if (this.ownerDocument) {
            this.ownerDocument.activeElement = this;
        }
        let cur = this.parentElement;
        while (cur) {
            if (cur.tagName === '#SHADOW-ROOT') {
                cur.activeElement = this;
                if (this.ownerDocument && cur.host) {
                    this.ownerDocument.activeElement = cur.host;
                }
                break;
            }
            cur = cur.parentElement;
        }
    }

    querySelector(selector) {
        return this.querySelectorAll(selector)[0] || null;
    }

    querySelectorAll(selector) {
        const matches = [];
        const testMatch = el => {
            if (selector === '#limis-feedback-root' && el.id === 'limis-feedback-root') return true;
            if (selector === '.lf-ov' && el.className?.includes('lf-ov')) return true;
            if (selector === '.lf-inv' && el.className?.includes('lf-inv')) return true;
            if (selector === '.lf-inv-title' && el.className?.includes('lf-inv-title')) return true;
            if (selector === '.lf-btn' && el.className?.includes('lf-btn')) return true;
            if (selector === '.lf-inv-dismiss' && el.className?.includes('lf-inv-dismiss')) return true;
            if (selector === '.lf-err' && el.className?.includes('lf-err')) return true;
            if (selector === 'link' && el.tagName === 'LINK') return true;
            if (selector === 'fieldset' && el.tagName === 'FIELDSET') return true;
            if (selector === 'input' && el.tagName === 'INPUT') return true;
            if (selector === 'textarea' && el.tagName === 'TEXTAREA') return true;
            if (selector === 'button' && el.tagName === 'BUTTON') return true;
            const radioMatch = selector.match(/^input\[name=([^\]]+)\]:checked$/);
            if (radioMatch && el.tagName === 'INPUT' && el.name === radioMatch[1] && el.checked) return true;
            const plainRadioMatch = selector.match(/^input\[name=([^\]]+)\]$/);
            if (plainRadioMatch && el.tagName === 'INPUT' && el.name === plainRadioMatch[1]) return true;
            if (selector.includes('input:not([tabindex="-1"]),textarea,button:not(:disabled)')) {
                if (el.disabled) return false;
                if (el.tabIndex === -1 || el.getAttribute('tabindex') === '-1') return false;
                if (el.tagName === 'A') return !!(el.href || el.getAttribute('href'));
                return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'BUTTON';
            }
            return false;
        };

        const walk = el => {
            if (testMatch(el)) matches.push(el);
            if (el.shadowRoot) {
                for (const srChild of el.shadowRoot.children) walk(srChild);
            }
            for (const child of el.children) walk(child);
        };
        for (const child of this.children) walk(child);
        return matches;
    }
}

function loadWidget({
    pageKey,
    page,
    lang,
    href = 'https://limis.example/services',
    storedPages,
    storedLanguage,
    storageAvailable = true,
    hidden = false,
    critical = '0',
    storedMs,
    storedUntil,
    inviteAfterSeconds,
    inviteMinPages,
    hasBody = true,
    fetchImpl
} = {}) {
    const values = new Map();
    if (storedPages !== undefined) values.set('lf_pages', storedPages);
    if (storedMs !== undefined) values.set('lf_ms', String(storedMs));
    if (storedUntil !== undefined) values.set('lf_until', String(storedUntil));
    if (storedLanguage !== undefined) values.set('language', String(storedLanguage));

    const localStorage = {
        getItem(key) {
            if (!storageAvailable) throw new Error('storage disabled');
            return values.has(key) ? values.get(key) : null;
        },
        setItem(key, value) {
            if (!storageAvailable) throw new Error('storage disabled');
            values.set(key, String(value));
        }
    };

    let intervalFn;
    const setInterval = fn => {
        intervalFn = fn;
        return 1;
    };

    const windowListeners = new Map();
    const addEventListener = (ev, fn) => {
        if (!windowListeners.has(ev)) windowListeners.set(ev, []);
        windowListeners.get(ev).push(fn);
    };
    const removeEventListener = (ev, fn) => {
        if (!windowListeners.has(ev)) return;
        const list = windowListeners.get(ev);
        const idx = list.indexOf(fn);
        if (idx !== -1) list.splice(idx, 1);
    };

    const docListeners = new Map();
    const doc = {
        hidden,
        activeElement: null,
        currentScript: {
            dataset: {
                ...(pageKey === undefined ? {} : { pageKey }),
                ...(page === undefined ? {} : { page }),
                critical,
                ...(lang === undefined ? {} : { lang }),
                ...(inviteAfterSeconds === undefined ? {} : { inviteAfterSeconds: String(inviteAfterSeconds) }),
                ...(inviteMinPages === undefined ? {} : { inviteMinPages: String(inviteMinPages) })
            },
            src: 'https://limis.example/tagasiside/widget.js'
        },
        body: null,
        documentElement: null,
        createElement: (tag, attrs) => {
            const el = new FakeElement(tag, attrs);
            el.ownerDocument = doc;
            return el;
        },
        createElementNS: (_ns, tag) => doc.createElement(tag),
        addEventListener: (ev, fn) => {
            if (!docListeners.has(ev)) docListeners.set(ev, []);
            docListeners.get(ev).push(fn);
        },
        querySelector: sel => doc.body?.querySelector(sel) || null,
        querySelectorAll: sel => doc.body?.querySelectorAll(sel) || []
    };
    const bodyEl = new FakeElement('body');
    bodyEl.ownerDocument = doc;
    doc.body = hasBody ? bodyEl : null;
    doc.documentElement = new FakeElement('html', { lang: 'et' });
    doc.documentElement.ownerDocument = doc;

    const window = {};
    const observers = [];
    class FakeMutationObserver {
        constructor(cb) {
            this.cb = cb;
            observers.push(this);
        }
        observe() {}
        disconnect() {}
    }
    const defaultFetch = async () => ({ ok: true, status: 200, json: async () => ({ token: 'mock-token' }) });

    runInNewContext(widgetSource, {
        document: doc,
        window,
        localStorage,
        location: new URL(href),
        URL,
        MutationObserver: FakeMutationObserver,
        addEventListener,
        removeEventListener,
        setInterval,
        fetch: fetchImpl || defaultFetch
    });

    return {
        api: window.LimisFeedback,
        pages: () => JSON.parse(values.get('lf_pages') || '[]'),
        document: doc,
        storage: values,
        tick: () => intervalFn?.(),
        mutateDocLang: nextLang => {
            doc.documentElement.lang = nextLang;
            for (const obs of observers) obs.cb([]);
        },
        triggerDomReady: () => {
            doc.body = bodyEl;
            for (const fn of docListeners.get('DOMContentLoaded') || []) fn();
        },
        emit: (event, detail) => {
            for (const fn of windowListeners.get(event) || []) {
                fn({ detail });
            }
        }
    };
}

test('data-page-key takes precedence over query and path', () => {
    const widget = loadWidget({
        pageKey: 'service-search',
        href: 'https://limis.example/services?p=home'
    });

    assert.deepEqual(widget.pages(), ['service-search']);
});

test('query parameter is used when data-page-key is absent', () => {
    const widget = loadWidget({ href: 'https://limis.example/services?p=account' });

    assert.deepEqual(widget.pages(), ['account']);
});

test('path is used when page key and query parameter are absent', () => {
    const widget = loadWidget({ href: 'https://limis.example/services/search' });

    assert.deepEqual(widget.pages(), ['/services/search']);
});

test('setPage trims keys, ignores empty keys and does not duplicate pages', () => {
    const widget = loadWidget({ pageKey: 'home' });

    widget.api.setPage('  service-search  ');
    widget.api.setPage('service-search');
    widget.api.setPage('   ');

    assert.deepEqual(widget.pages(), ['home', 'service-search']);
});

test('invalid saved page data is recovered', () => {
    const widget = loadWidget({ pageKey: 'home', storedPages: '{invalid' });

    assert.deepEqual(widget.pages(), ['home']);
});

test('widget initialization and page updates tolerate unavailable local storage', () => {
    const widget = loadWidget({ pageKey: 'home', storageAvailable: false });

    assert.doesNotThrow(() => widget.api.setPage('service-search'));
});

test('auto-invite appears after 45 seconds and at least 2 distinct pages', () => {
    const widget = loadWidget({
        pageKey: 'page-1',
        storedPages: JSON.stringify(['page-1', 'page-2']),
        storedMs: 44000
    });

    assert.equal(widget.document.querySelector('.lf-inv'), null);
    widget.tick(); // advances to 45000 ms
    const invite = widget.document.querySelector('.lf-inv');
    assert.notEqual(invite, null);
    assert.equal(invite.getAttribute('role'), 'region');
});

test('auto-invite does not appear when fewer than 2 distinct pages have been visited', () => {
    const widget = loadWidget({
        pageKey: 'page-1',
        storedPages: JSON.stringify(['page-1']),
        storedMs: 50000
    });

    widget.tick();
    assert.equal(widget.document.querySelector('.lf-inv'), null);
});

test('auto-invite does not advance elapsed timer when document is hidden', () => {
    const widget = loadWidget({
        pageKey: 'page-1',
        storedPages: JSON.stringify(['page-1', 'page-2']),
        storedMs: 40000,
        hidden: true
    });

    widget.tick();
    assert.equal(widget.storage.get('lf_ms'), '40000');
    assert.equal(widget.document.querySelector('.lf-inv'), null);
});

test('auto-invite is suppressed when critical operation is active via dataset or API', () => {
    const widget = loadWidget({
        pageKey: 'page-1',
        storedPages: JSON.stringify(['page-1', 'page-2']),
        storedMs: 44000,
        critical: '1'
    });

    widget.tick();
    assert.equal(widget.document.querySelector('.lf-inv'), null);

    // Turn critical off via API
    widget.api.setCritical(false);
    widget.tick();
    assert.notEqual(widget.document.querySelector('.lf-inv'), null);

    // Turn critical on via event -> hides invite
    widget.emit('limis-feedback:critical', { active: true });
    assert.equal(widget.document.querySelector('.lf-inv'), null);
});

test('auto-invite is suppressed when 30-day suppression timestamp is active', () => {
    const futureTimestamp = Date.now() + 10 * 864e5; // 10 days in future
    const widget = loadWidget({
        pageKey: 'page-1',
        storedPages: JSON.stringify(['page-1', 'page-2']),
        storedMs: 50000,
        storedUntil: futureTimestamp
    });

    widget.tick();
    assert.equal(widget.document.querySelector('.lf-inv'), null);
});

test('dismissing auto-invite hides it and sets 30-day suppression timestamp', () => {
    const widget = loadWidget({
        pageKey: 'page-1',
        storedPages: JSON.stringify(['page-1', 'page-2']),
        storedMs: 44000
    });

    widget.tick();
    const invite = widget.document.querySelector('.lf-inv');
    assert.notEqual(invite, null);

    const dismissBtn = invite.querySelector('.lf-inv-dismiss');
    assert.notEqual(dismissBtn, null);
    dismissBtn.onclick();

    assert.equal(widget.document.querySelector('.lf-inv'), null);
    const suppressedUntil = Number(widget.storage.get('lf_until'));
    assert.ok(suppressedUntil > Date.now() + 29 * 864e5);
});

test('clicking trigger button opens modal dialog and sets accessibility attributes', () => {
    const widget = loadWidget({ pageKey: 'home' });
    const triggerBtn = widget.document.querySelector('.lf-btn');
    assert.notEqual(triggerBtn, null);

    triggerBtn.onclick();
    const overlay = widget.document.querySelector('.lf-ov');
    assert.notEqual(overlay, null);

    const dialog = overlay.children.find(el => el.getAttribute('role') === 'dialog');
    assert.notEqual(dialog, null);
    assert.equal(dialog.getAttribute('aria-modal'), 'true');
    assert.ok(dialog.getAttribute('aria-label') === 'Tagasiside küsitlus' || dialog.getAttribute('aria-labelledby') === 'lf-h');
    assert.equal(dialog.getAttribute('aria-describedby'), 'lf-sub');
    const host = widget.document.querySelector('#limis-feedback-root');
    assert.notEqual(host.shadowRoot, null);
    assert.equal(host.shadowRoot.activeElement.id, 'lf-h');
    assert.equal(host.shadowRoot.activeElement.tabIndex, -1);
});

test('escape key closes modal and sets 30-day suppression', () => {
    const widget = loadWidget({ pageKey: 'home' });
    const triggerBtn = widget.document.querySelector('.lf-btn');
    triggerBtn.onclick();

    assert.notEqual(widget.document.querySelector('.lf-ov'), null);

    const dialog = widget.document.querySelector('.lf-ov').children[0];
    dialog.onkeydown({ key: 'Escape' });

    assert.equal(widget.document.querySelector('.lf-ov'), null);
    const suppressedUntil = Number(widget.storage.get('lf_until'));
    assert.ok(suppressedUntil > Date.now() + 29 * 864e5);
});

test('modal dialog sets inert on background elements and restores it on close', () => {
    const widget = loadWidget({ pageKey: 'home' });
    const bgSibling = widget.document.createElement('main');
    widget.document.body.append(bgSibling);
    const host = widget.document.querySelector('#limis-feedback-root');
    const triggerBtn = widget.document.querySelector('.lf-btn');
    assert.equal(triggerBtn.inert, undefined);

    triggerBtn.onclick();
    assert.equal(triggerBtn.inert, true);
    assert.equal(bgSibling.inert, true);
    assert.equal(host.inert, undefined);

    const dialog = widget.document.querySelector('.lf-ov').children[0];
    dialog.onkeydown({ key: 'Escape' });
    assert.equal(triggerBtn.inert, false);
    assert.equal(bgSibling.inert, false);
});

test('tab key navigation is trapped within modal dialog controls', () => {
    const widget = loadWidget({ pageKey: 'home' });
    const host = widget.document.querySelector('#limis-feedback-root');
    const triggerBtn = widget.document.querySelector('.lf-btn');
    triggerBtn.onclick();

    const dialog = widget.document.querySelector('.lf-ov').children[0];
    const controls = dialog.querySelectorAll('input:not([tabindex="-1"]),textarea,button:not(:disabled),a[href]');
    const firstControl = controls[0];
    const lastControl = controls[controls.length - 1];
    assert.equal(lastControl.tagName, 'A');

    let defaultPrevented = false;
    const preventDefault = () => { defaultPrevented = true; };

    // Shift+Tab on first control focuses last control
    firstControl.focus();
    dialog.onkeydown({ key: 'Tab', shiftKey: true, preventDefault });
    assert.equal(defaultPrevented, true);
    assert.equal(host.shadowRoot.activeElement, lastControl);

    // Shift+Tab on heading also wraps to last control
    const heading = dialog.children.find(el => el.id === 'lf-h');
    heading.focus();
    defaultPrevented = false;
    dialog.onkeydown({ key: 'Tab', shiftKey: true, preventDefault });
    assert.equal(defaultPrevented, true);
    assert.equal(host.shadowRoot.activeElement, lastControl);

    // Tab on last control focuses first control
    defaultPrevented = false;
    lastControl.focus();
    dialog.onkeydown({ key: 'Tab', shiftKey: false, preventDefault });
    assert.equal(defaultPrevented, true);
    assert.equal(host.shadowRoot.activeElement, firstControl);
});

test('widget resolves language from URL ?lang=ru and syncs to localStorage language key', () => {
    const widget = loadWidget({
        href: 'https://limis.narva.ee/start/main.php?lang=ru'
    });
    const triggerBtn = widget.document.querySelector('.lf-btn');
    assert.equal(triggerBtn.textContent, 'Оценить LIMIS');
    assert.equal(widget.storage.get('language'), 'ru');
    assert.equal(widget.api.getLanguage(), 'ru');
});

test('widget resolves language from localStorage language item when URL has no lang param', () => {
    const widget = loadWidget({
        href: 'https://limis.narva.ee/start/main.php',
        storedLanguage: 'ru'
    });
    const triggerBtn = widget.document.querySelector('.lf-btn');
    assert.equal(triggerBtn.textContent, 'Оценить LIMIS');
    assert.equal(widget.api.getLanguage(), 'ru');
});

test('widget prioritizes URL parameter ?lang over localStorage language', () => {
    const widget = loadWidget({
        href: 'https://limis.narva.ee/start/main.php?lang=et',
        storedLanguage: 'ru'
    });
    const triggerBtn = widget.document.querySelector('.lf-btn');
    assert.equal(triggerBtn.textContent, 'Hinda LIMIS-t');
    assert.equal(widget.storage.get('language'), 'et');
    assert.equal(widget.api.getLanguage(), 'et');
});

test('widget LimisFeedback.setLanguage dynamically changes language and syncs to localStorage', () => {
    const widget = loadWidget({
        href: 'https://limis.narva.ee/start/main.php?lang=et'
    });
    const triggerBtn = widget.document.querySelector('.lf-btn');
    assert.equal(triggerBtn.textContent, 'Hinda LIMIS-t');

    widget.api.setLanguage('ru');
    assert.equal(triggerBtn.textContent, 'Оценить LIMIS');
    assert.equal(widget.storage.get('language'), 'ru');
    assert.equal(widget.api.getLanguage(), 'ru');

    widget.emit('limis-feedback:lang', { lang: 'et' });
    assert.equal(triggerBtn.textContent, 'Hinda LIMIS-t');
    assert.equal(widget.storage.get('language'), 'et');
    assert.equal(widget.api.getLanguage(), 'et');
});

test('localStorage language is preserved over data-lang when URL has no lang parameter', () => {
    const widget = loadWidget({
        href: 'https://limis.narva.ee/start/main.php',
        lang: 'et',
        storedLanguage: 'ru'
    });
    const triggerBtn = widget.document.querySelector('.lf-btn');
    assert.equal(triggerBtn.textContent, 'Оценить LIMIS');
    assert.equal(widget.storage.get('language'), 'ru');
    assert.equal(widget.api.getLanguage(), 'ru');
});

test('CustomEvent supports scalar details and limis-feedback:page event', () => {
    const widget = loadWidget({
        pageKey: 'page-1',
        storedMs: 45000
    });

    widget.emit('limis-feedback:page', 'page-2');
    assert.deepEqual(widget.pages(), ['page-1', 'page-2']);

    widget.emit('limis-feedback:lang', 'ru');
    assert.equal(widget.api.getLanguage(), 'ru');

    widget.emit('limis-feedback:critical', true);
    widget.tick();
    assert.equal(widget.document.querySelector('.lf-inv'), null);

    widget.emit('limis-feedback:critical', false);
    widget.tick();
    const invite = widget.document.querySelector('.lf-inv');
    assert.notEqual(invite, null);
    assert.equal(invite.querySelector('.lf-inv-title').textContent, 'Помогите сделать LIMIS лучше!');

    // Dynamic language switch also updates visible invite banner
    widget.api.setLanguage('et');
    assert.equal(invite.querySelector('.lf-inv-title').textContent, 'Aita muuta LIMIS paremaks!');
});

test('widget defers button mount until DOMContentLoaded when body is absent', () => {
    const widget = loadWidget({ pageKey: 'home', hasBody: false });
    assert.equal(widget.document.querySelector('.lf-btn'), null);

    widget.triggerDomReady();
    assert.notEqual(widget.document.querySelector('.lf-btn'), null);
});

test('form validates required answers, submits JSON with emoji-safe slicing, and shows thank-you screen', async () => {
    const requests = [];
    const widget = loadWidget({
        pageKey: 'home',
        page: 'eservices',
        fetchImpl: async (url, init) => {
            requests.push({ url, init });
            if (url.endsWith('token.php')) {
                return { ok: true, status: 200, json: async () => ({ token: 'tok-123' }) };
            }
            return { ok: true, status: 200, json: async () => ({ ok: true }) };
        }
    });

    widget.document.querySelector('.lf-btn').onclick();
    const dialog = widget.document.querySelector('.lf-ov').children[0];

    // Wait for initial token fetch
    await Promise.resolve();

    // Missing required selections -> shows validation error and focuses first missing question
    await dialog.onsubmit({ preventDefault() {} });
    const errBox = dialog.querySelector('.lf-err');
    assert.equal(errBox.style.display, 'flex');
    assert.equal(errBox.getAttribute('role'), 'alert');
    assert.equal(errBox.getAttribute('aria-atomic'), 'true');
    assert.equal(errBox.getAttribute('aria-live'), null);
    const host = widget.document.querySelector('#limis-feedback-root');
    assert.equal(host.shadowRoot.activeElement.name, 'purpose');

    // Select required answers and fill 505 code points including emoji surrogate pairs
    dialog.querySelectorAll('input').find(i => i.name === 'purpose' && i.value === 'eservices').checked = true;
    dialog.querySelectorAll('input').find(i => i.name === 'completed' && i.value === 'yes').checked = true;
    dialog.querySelectorAll('input').find(i => i.name === 'ease_rating' && String(i.value) === '5').checked = true;
    const textarea = dialog.querySelector('textarea');
    textarea.value = '😀'.repeat(505);

    await dialog.onsubmit({ preventDefault() {} });

    const submitCall = requests.find(r => r.url.endsWith('submit.php'));
    assert.ok(submitCall);
    const payload = JSON.parse(submitCall.init.body);
    assert.equal(payload.token, 'tok-123');
    assert.equal(payload.page_group, 'eservices');
    assert.equal([...payload.comment].length, 500);
    assert.equal(dialog.children[0].textContent, 'Täname tagasiside eest!');
    assert.equal(dialog.children[0].getAttribute('role'), 'status');
    const okBtn = dialog.querySelector('button');
    assert.equal(okBtn.getAttribute('aria-describedby'), 'lf-h');
    assert.equal(host.shadowRoot.activeElement, okBtn);
});

test('form handles 409 duplicate and 429 rate-limit errors appropriately', async () => {
    let statusToReturn = 409;
    let tokenSeq = 1;
    const widget = loadWidget({
        pageKey: 'home',
        fetchImpl: async url => {
            if (url.endsWith('token.php')) {
                return { ok: true, status: 200, json: async () => ({ token: `tok-${tokenSeq++}` }) };
            }
            return { ok: false, status: statusToReturn, json: async () => ({ error: 'err' }) };
        }
    });

    widget.document.querySelector('.lf-btn').onclick();
    const dialog = widget.document.querySelector('.lf-ov').children[0];
    dialog.querySelectorAll('input').find(i => i.name === 'purpose').checked = true;
    dialog.querySelectorAll('input').find(i => i.name === 'completed').checked = true;
    dialog.querySelectorAll('input').find(i => i.name === 'ease_rating').checked = true;

    await dialog.onsubmit({ preventDefault() {} });
    const submitBtn = dialog.querySelectorAll('button').find(b => b.type === 'submit');
    assert.equal(submitBtn.disabled, false);
    const errText = dialog.querySelector('.lf-err').children.map(c => c.textContent).join(' ');
    assert.match(errText, /juba saadetud|уже отправлен/i);

    statusToReturn = 429;
    await dialog.onsubmit({ preventDefault() {} });
    assert.equal(submitBtn.disabled, true);
    const rateErrText = dialog.querySelector('.lf-err').children.map(c => c.textContent).join(' ');
    assert.match(rateErrText, /Liiga palju|Слишком много/i);
});

test('widget isolates styles in Shadow DOM and syncs on <html lang> mutation', () => {
    const widget = loadWidget({ pageKey: 'home' });
    const host = widget.document.querySelector('#limis-feedback-root');
    assert.notEqual(host, null);
    assert.notEqual(host.shadowRoot, null);

    const link = host.shadowRoot.querySelector('link');
    assert.notEqual(link, null);
    assert.equal(link.href, 'https://limis.example/tagasiside/widget.css');

    const triggerBtn = widget.document.querySelector('.lf-btn');
    assert.equal(triggerBtn.textContent, 'Hinda LIMIS-t');

    widget.mutateDocLang('ru');
    assert.equal(triggerBtn.textContent, 'Оценить LIMIS');
    assert.equal(widget.api.getLanguage(), 'ru');
    assert.equal(widget.storage.get('language'), 'ru');
    assert.equal(host.lang, 'ru');
});

test('screen reader attributes enforce lang scope, required groups, and non-duplicated invite label', () => {
    const widget = loadWidget({
        href: 'https://limis.narva.ee/start/main.php?lang=ru',
        storedPages: JSON.stringify(['page-1', 'page-2']),
        storedMs: 44000
    });
    const host = widget.document.querySelector('#limis-feedback-root');
    assert.equal(host.lang, 'ru');

    widget.tick();
    const invite = widget.document.querySelector('.lf-inv');
    assert.equal(invite.lang, 'ru');
    assert.equal(invite.getAttribute('aria-labelledby'), 'lf-inv-title');
    assert.equal(invite.getAttribute('aria-label'), null);

    widget.document.querySelector('.lf-btn').onclick();
    const dialog = widget.document.querySelector('.lf-ov').children[0];
    assert.equal(dialog.lang, 'ru');
    const fieldsets = dialog.querySelectorAll('fieldset');
    assert.equal(fieldsets[0].getAttribute('aria-required'), 'true');
    assert.equal(fieldsets[1].getAttribute('aria-required'), 'true');
    assert.equal(fieldsets[2].getAttribute('aria-required'), 'true');
    assert.equal(fieldsets[3].getAttribute('aria-required'), null);
});
