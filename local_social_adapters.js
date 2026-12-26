// خطوات المتصفح الخاصة بـ X ولينكدإن.
// كل محوّل: session (هل الحساب داخل؟) ، compose (تجهيز المنشور بدون نشر) ، submit (الضغط على نشر) ، find (هل المنشور نزل؟)
const sleep = ms => new Promise(r => setTimeout(r, ms));
const squash = s => String(s || '').replace(/https?:\/\/\S+/g, '').replace(/[\s\u200e\u200f]+/g, ' ').trim();
const snippetOf = text => squash(text).slice(0, 60);

// blocked: الحساب يحتاج تدخل صاحبه (دخول أو تحقق) — البوت يتوقف ولا يحاول تجاوزه
class BlockedError extends Error {
    constructor(reason, url) { super(reason); this.blocked = true; this.url = url; }
}
// fatal: إعادة المحاولة لن تفيد
class FatalError extends Error {
    constructor(message) { super(message); this.fatal = true; }
}

async function poll(fn, timeout, step = 500) {
    const end = Date.now() + timeout;
    for (;;) {
        const v = await fn().catch(e => { if (e.blocked || e.fatal) throw e; return null; });
        if (v) return v;
        if (Date.now() > end) return null;
        await sleep(step);
    }
}

const isVideoFile = file => /\.(mp4|mov|m4v|webm|avi|mkv)$/i.test(file || '');
const UPLOAD_MS = 25 * 60 * 1000; // رفع فيديو 100 ميجا من إنترنت منزلي بطيء

async function typeText(page, editor, text) {
    await editor.click();
    const lines = text.replace(/\r/g, '').split('\n');
    for (let i = 0; i < lines.length; i++) {
        if (lines[i]) {
            // المسافة بعد الهاشتاج أو المنشن تقفل قائمة الاقتراحات قبل Enter
            await page.keyboard.sendCharacter(/[#@]\S+$/.test(lines[i]) ? lines[i] + ' ' : lines[i]);
            await sleep(150);
        }
        if (i < lines.length - 1) await page.keyboard.press('Enter');
    }
    await sleep(800);
    const typed = await editor.evaluate(el => el.tagName === 'TEXTAREA' ? el.value : el.innerText);
    const flat = s => String(s).replace(/[\s\u200b\u200e\u200f\ufeff]+/g, '');
    if (flat(typed) !== flat(text)) throw new Error('النص داخل صندوق الكتابة لا يطابق نص المنشور، فلم يتم النشر.');
}

// زر ظاهر داخل نافذة الكتابة (أو الصفحة) بالاسم، مع البحث داخل Shadow DOM
async function button(page, source, { inDialog = false } = {}) {
    const h = await page.evaluateHandle((src, dialogOnly) => {
        const re = new RegExp(src, 'i');
        const all = [];
        const walk = (root, inside) => {
            for (const el of root.querySelectorAll('*')) {
                const here = inside || Boolean(el.closest('[role="dialog"]'));
                if ((el.tagName === 'BUTTON' || el.getAttribute('role') === 'button' || el.tagName === 'A') && (here || !dialogOnly)) all.push(el);
                if (el.shadowRoot) walk(el.shadowRoot, here);
            }
        };
        walk(document, false);
        return all.find(el => {
            const r = el.getBoundingClientRect();
            if (!r.width || !r.height || el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
            return re.test((el.innerText || '').trim()) || re.test((el.getAttribute('aria-label') || '').trim());
        }) || null;
    }, source, inDialog);
    return h.asElement();
}

// ───────────── X ─────────────
const X_BLOCKED = /x\.com\/(login|account\/access|i\/flow\/|i\/jf\/onboarding|logout)/;
const X_POST = '^(post|نشر)$';
const xTime = id => Number((BigInt(id) >> 22n) + 1288834974657n); // وقت النشر محفوظ داخل رقم المنشور
function xCheck(page) {
    if (X_BLOCKED.test(page.url())) throw new BlockedError('X يطلب تسجيل الدخول أو التحقق', page.url());
}

const twitter = {
    label: 'X (تويتر)',
    loginUrl: 'https://x.com/login',

    async session(page, cfg) {
        await page.goto('https://x.com/home', { waitUntil: 'domcontentloaded', timeout: 60000 });
        const handle = await poll(async () => {
            xCheck(page);
            if (await page.$('[data-testid="loginButton"], a[href*="mode=login"], a[href="/login"]')) throw new BlockedError('X يطلب تسجيل الدخول', page.url());
            // زر الحساب في القائمة الجانبية ينتهي بـ @اسم_المستخدم، ورابط الملف الشخصي بديل له
            return page.evaluate(() => {
                for (const b of document.querySelectorAll('button')) {
                    const m = b.innerText.trim().match(/@(\w{1,15})$/);
                    if (m && !b.closest('article, main')) return m[1];
                }
                const link = document.querySelector('[data-testid="AppTabBar_Profile_Link"], a[aria-label="Profile"], a[aria-label="الملف الشخصي"]');
                return link ? link.getAttribute('href').replace('/', '') : null;
            });
        }, 30000);
        if (!handle) throw new Error('لم تكتمل صفحة X.');
        if (cfg.handle && cfg.handle.toLowerCase() !== handle.toLowerCase()) {
            throw new FatalError(`الحساب المفتوح @${handle} ليس الحساب المحدد @${cfg.handle}.`);
        }
        return { identity: handle };
    },

    async compose(page, cfg, { text, mediaPath }) {
        await page.goto('https://x.com/home', { waitUntil: 'domcontentloaded', timeout: 60000 });
        const open = await poll(async () => { xCheck(page); return page.$('a[href="/compose/post"]'); }, 30000);
        if (!open) throw new Error('لم يظهر زر إنشاء منشور في X.');
        await sleep(2000);
        await open.click();
        const editor = await poll(async () => { xCheck(page); return page.$('[role="dialog"] textarea, [role="dialog"] [contenteditable="true"]'); }, 30000);
        if (!editor) throw new Error('لم يظهر صندوق كتابة X.');
        if (text) await typeText(page, editor, text);
        if (mediaPath) {
            const input = await page.$('[role="dialog"] input[type="file"]');
            if (!input) throw new Error('لم يظهر زر إرفاق الوسائط في X.');
            await input.uploadFile(mediaPath);
            if (!await poll(() => page.$('[role="dialog"] img[src^="blob:"], [role="dialog"] video'), 60000)) throw new Error('لم تظهر الوسائط في X.');
        }
        const ready = await poll(async () => {
            xCheck(page);
            return button(page, X_POST, { inDialog: true });
        }, isVideoFile(mediaPath) ? UPLOAD_MS : mediaPath ? 300000 : 15000);
        if (!ready) throw new Error('زر النشر في X غير متاح (النص أطول من المسموح أو الوسائط لم تكتمل).');
    },

    async submit(page) {
        const post = await button(page, X_POST, { inDialog: true });
        if (!post) throw new Error('اختفى زر النشر في X.');
        const reply = page.waitForResponse(r => /\/Create(Tweet|Post|NoteTweet)/.test(r.url()) && r.request().method() === 'POST', { timeout: 60000 }).catch(() => null);
        await post.click();
        const res = await reply;
        if (!res) { xCheck(page); return null; }
        const body = await res.json().catch(() => null);
        const id = body?.data?.create_tweet?.tweet_results?.result?.rest_id;
        if (id) return { url: `https://x.com/i/status/${id}` };
        const err = body?.errors?.[0];
        if (!err) return null;
        // 226 = X اشتبه في نشاط آلي، 326/64 = الحساب مقفل أو موقوف
        if ([226, 326, 64].includes(err.code)) throw new BlockedError('X أوقف النشر ويطلب مراجعة الحساب', 'https://x.com/home');
        const rejected = new FatalError('رفض X المنشور: ' + String(err.message || err.code).slice(0, 200));
        rejected.notPosted = true;
        throw rejected;
    },

    async find(page, cfg, { text, since }) {
        const snippet = snippetOf(text);
        if (snippet.length < 15) return { state: 'unknown' };
        const { identity } = await this.session(page, cfg);
        await page.goto('https://x.com/' + identity, { waitUntil: 'domcontentloaded', timeout: 60000 });
        if (!await poll(() => page.$('article a[href*="/status/"]'), 30000)) return { state: 'unknown' };
        await sleep(3000);
        const items = await page.$$eval('article', (list, me) => list.map(a => ({
            text: a.innerText,
            id: [...a.querySelectorAll('a[href*="/status/"]')].map(l => l.getAttribute('href').match(/^\/(\w+)\/status\/(\d+)/))
                .find(m => m && m[1].toLowerCase() === me)?.[2] || null
        })), identity.toLowerCase());
        const hit = items.find(i => i.id && squash(i.text).includes(snippet) && xTime(i.id) >= since - 120000);
        return hit ? { state: 'found', url: 'https://x.com/i/status/' + hit.id } : { state: 'absent' };
    }
};

// ───────────── لينكدإن ─────────────
const LI_BLOCKED = /linkedin\.com\/(login|checkpoint|authwall|uas\/|signup|m\/login)/;
function liCheck(page) {
    if (LI_BLOCKED.test(page.url())) throw new BlockedError('لينكدإن يطلب تسجيل الدخول أو التحقق', page.url());
}

const LI = {
    start: '^(start a post|create a post|ابدأ منشور.*|بدء منشور|إنشاء منشور|انشاء منشور)$',
    media: '^(إضافة وسائط إعلامية|add media|add a photo|add photo|photo|media|إضافة وسائط|إضافة صورة|صورة|وسائط)$',
    next: '^(next|done|التالي|تم)$',
    post: '^(post|نشر)$'
};
// لينكدإن يرفع الفيديو بعد الضغط على «نشر»، وإغلاق المتصفح قبل اكتمال الرفع يُفشل المنشور
const liUploads = new WeakMap();
function trackUploads(page) {
    const state = { active: new Set(), last: Date.now() };
    const done = r => { if (state.active.delete(r)) state.last = Date.now(); };
    page.on('request', r => { if (r.method() === 'PUT' || /upload/i.test(r.url()) && r.method() === 'POST') { state.active.add(r); state.last = Date.now(); } });
    page.on('requestfinished', done);
    page.on('requestfailed', done);
    liUploads.set(page, state);
}
const activityTime = id => Number(BigInt(id) >> 22n);

const linkedin = {
    label: 'لينكدإن',
    loginUrl: 'https://www.linkedin.com/login',

    async session(page) {
        await page.goto('https://www.linkedin.com/feed/', { waitUntil: 'domcontentloaded', timeout: 60000 });
        await sleep(3000);
        liCheck(page);
        if (!/linkedin\.com\/feed/.test(page.url())) throw new Error('لم تكتمل صفحة لينكدإن.');
        return { identity: null };
    },

    async compose(page, cfg, { text, mediaPath }) {
        await page.goto(cfg.companyUrl + '/admin/page-posts/published/', { waitUntil: 'domcontentloaded', timeout: 60000 });
        await sleep(4000);
        liCheck(page);
        if (/\/404|unavailable/.test(page.url())) throw new FatalError('رابط صفحة لينكدإن غير صحيح: الصفحة غير موجودة.');
        if (!/\/company\/[^/]+\/admin/.test(page.url())) throw new FatalError('الحساب المفتوح ليس مديرًا لصفحة لينكدإن المحددة.');

        const start = await poll(() => button(page, LI.start), 30000);
        if (!start) throw new Error('لم يظهر زر «ابدأ منشورًا» في صفحة لينكدإن.');
        await start.click();
        const findEditor = async () => (await page.$('[role="dialog"] [contenteditable="true"]')) || page.$('>>> [role="dialog"] >>> [contenteditable="true"]');
        if (!await poll(findEditor, 30000)) throw new Error('لم تظهر نافذة كتابة لينكدإن.');

        // تأكيد أن المنشور باسم الصفحة وليس الحساب الشخصي
        const dialogText = await page.evaluate(() => {
            const read = root => [...root.childNodes].map(n => n.nodeType === 3 ? n.textContent
                : n.nodeType === 1 && !['STYLE', 'SCRIPT'].includes(n.tagName) ? (n.shadowRoot ? read(n.shadowRoot) : '') + ' ' + (n.alt || '') + ' ' + read(n) : '').join(' ');
            const find = root => {
                for (const el of root.querySelectorAll('*')) {
                    if (el.getAttribute('role') === 'dialog') return el;
                    const inner = el.shadowRoot && find(el.shadowRoot);
                    if (inner) return inner;
                }
                return null;
            };
            const d = find(document);
            return d ? read(d) : '';
        });
        if (!squash(dialogText).includes(squash(cfg.pageName))) {
            throw new FatalError(`نافذة لينكدإن ليست باسم صفحة «${cfg.pageName}»، فتم الإلغاء حتى لا يُنشر على حسابك الشخصي.`);
        }

        if (isVideoFile(mediaPath)) trackUploads(page);
        if (mediaPath) {
            const media = await poll(() => button(page, LI.media, { inDialog: true }), 15000);
            if (!media) throw new Error('لم يظهر زر الوسائط في لينكدإن.');
            const chooser = page.waitForFileChooser({ timeout: 8000 }).catch(() => null);
            await media.click();
            const picked = await chooser;
            if (picked) await picked.accept([mediaPath]);
            else {
                const input = await page.$('>>> input[type="file"]');
                if (!input) throw new Error('لم يظهر اختيار الملف في لينكدإن.');
                await input.uploadFile(mediaPath);
            }
            const next = await poll(() => button(page, LI.next, { inDialog: true }), isVideoFile(mediaPath) ? UPLOAD_MS : 300000);
            if (!next) throw new Error('لم تكتمل وسائط لينكدإن.');
            await next.click();
        }
        const editor = await poll(findEditor, 30000);
        if (!editor) throw new Error('لم يظهر صندوق كتابة لينكدإن.');
        if (text) await typeText(page, editor, text);
        if (!await poll(() => button(page, LI.post, { inDialog: true }), mediaPath ? 300000 : 15000)) throw new Error('زر النشر في لينكدإن غير متاح.');
    },

    async submit(page) {
        let urn = null;
        const listen = async r => {
            if (r.request().method() !== 'POST' || !r.ok() || !/share|contentcreation/i.test(r.url())) return;
            const m = (await r.text().catch(() => '')).match(/urn:li:(?:share|activity|ugcPost):\d+/);
            if (m) urn = urn || m[0];
        };
        page.on('response', listen);
        try {
            const post = await button(page, LI.post, { inDialog: true });
            if (!post) throw new Error('اختفى زر النشر في لينكدإن.');
            await post.click();
            const uploads = liUploads.get(page);
            await poll(async () => { liCheck(page); return urn; }, uploads ? UPLOAD_MS : 90000);
            if (urn && uploads) await poll(async () => uploads.active.size === 0 && Date.now() - uploads.last > 15000, UPLOAD_MS);
        } finally {
            page.off('response', listen);
        }
        return urn ? { url: 'https://www.linkedin.com/feed/update/' + urn } : null;
    },

    async find(page, cfg, { text, since }) {
        const snippet = snippetOf(text);
        if (snippet.length < 15) return { state: 'unknown' };
        await page.goto(cfg.companyUrl + '/admin/page-posts/published/', { waitUntil: 'domcontentloaded', timeout: 60000 });
        await sleep(3000);
        liCheck(page);
        if (!await poll(() => page.$('[data-urn*="urn:li:activity:"]'), 30000)) return { state: 'unknown' };
        await sleep(3000);
        const items = await page.$$eval('[data-urn*="urn:li:activity:"]', list => list.map(el => ({
            id: (el.getAttribute('data-urn').match(/activity:(\d+)/) || [])[1], text: el.innerText
        })));
        const hit = items.find(i => i.id && squash(i.text).includes(snippet) && activityTime(i.id) >= since - 120000);
        return hit ? { state: 'found', url: 'https://www.linkedin.com/feed/update/urn:li:activity:' + hit.id } : { state: 'absent' };
    }
};

module.exports = { adapters: { twitter, linkedin }, BlockedError, FatalError };
