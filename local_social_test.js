// اختبار الناشر المحلي بمنصات وهمية: node local_social_test.js (لا يفتح متصفحًا ولا ينشر)
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const auth = require('./local_social_auth');
const { createWorker } = require('./local_social_worker');
const { BlockedError, FatalError } = require('./local_social_adapters');

const SECRET = 'test-secret';
const settle = () => new Promise(r => setTimeout(r, 60));

function setup({ posts, behave = {}, config = {} }) {
    const ctx = { time: new Date('2026-12-27T10:00:00Z'), sent: [], notes: [], windows: 0, closeWindow: null, owner: { id: 'o', auto_reply_config: { keep: 1 } }, config: { twitter: { enabled: true }, linkedin: { enabled: true }, ...config } };
    const rows = posts.map((p, i) => {
        const post = { id: 'p' + i, content: 'منشور تجريبي رقم ' + i, platforms: ['twitter'], mediaUrl: null, ...p };
        if (!post.localSignature) post.localSignature = auth.signLocalPost(post, SECRET);
        return { id: post.id, status: 'PUBLISHED', content: post.content, media_urls: [], platforms: post.platforms, publish_time: p.due || '2026-12-27T09:00:00Z', post_results: post };
    });
    const supabase = { from: table => {
        if (table === 'user_profiles') {
            const p = { select: () => p, eq: () => p, maybeSingle: async () => ({ data: structuredClone(ctx.owner) }), update: patch => ({ eq: async () => Object.assign(ctx.owner, structuredClone(patch)) }) };
            return p;
        }
        const q = { select: () => q, gte: () => q, order: async () => ({ data: structuredClone(rows) }) };
        q.eq = (col, v) => (col === 'id' ? { maybeSingle: async () => ({ data: rows.find(r => r.id === v) }) } : q);
        q.update = patch => ({ eq: async (c, id) => Object.assign(rows.find(r => r.id === id), patch) });
        return q;
    } };
    const fake = label => ({
        label, loginUrl: 'x',
        session: async () => { if (behave.session) await behave.session(ctx); return {}; },
        compose: async (pg, c, { text }) => { if (behave.compose) await behave.compose(ctx); ctx.text = text; },
        submit: async () => { if (behave.submit) { const r = await behave.submit(ctx); if (r !== undefined) return r; } ctx.sent.push(ctx.text); return { url: 'https://x.com/i/status/1' }; },
        find: async () => (behave.find ? behave.find(ctx) : { state: 'unknown' })
    });
    ctx.rows = rows;
    ctx.stateFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sf-test-')), 'state.json');
    ctx.make = () => createWorker({
        supabase, secret: SECRET, notify: async t => { ctx.notes.push(t); }, log: () => {},
        list: { twitter: fake('X'), linkedin: fake('LinkedIn') }, run: (p, fn) => fn({}),
        openWindow: () => { ctx.windows++; return new Promise(r => { ctx.closeWindow = r; }); },
        getConfig: () => ctx.config, setConfig: c => { ctx.config = c; },
        stateFile: ctx.stateFile, now: () => ctx.time
    });
    ctx.worker = ctx.make();
    ctx.status = (id = 'p0', p = 'twitter') => JSON.parse(fs.readFileSync(ctx.stateFile, 'utf8')).posts[`${id}:${p}`]?.status;
    return ctx;
}

const tests = {
    async 'ينشر مرة واحدة ويسجل النتيجة في الموقع ويرسل إشعارًا'() {
        const c = setup({ posts: [{ platforms: ['facebook', 'twitter', 'linkedin'] }] });
        await c.worker.tick(); await c.worker.tick(); await c.make().tick();
        assert.equal(c.sent.length, 2);
        assert.equal(c.rows[0].post_results.localResults.twitter.status, 'published');
        assert.equal(c.notes.filter(n => n.includes('✅')).length, 2);
        delete c.rows[0].post_results.localResults; // الموقع كتب نسخة أقدم
        await c.worker.tick();
        assert.equal(c.sent.length, 2);
        assert.equal(c.rows[0].post_results.localResults.linkedin.status, 'published');
    },
    async 'يرفض منشورًا تغير نصه بدون اعتماد'() {
        const c = setup({ posts: [{ localSignature: 'x'.repeat(64) }] });
        await c.worker.tick();
        assert.equal(c.sent.length, 0); assert.equal(c.status(), 'failed');
    },
    async 'أي عدد من المنشورات وفي أي ساعة'() {
        const c = setup({ posts: [{}, {}, {}, {}, {}] });
        c.time = new Date('2026-12-28T01:30:00Z');
        await c.worker.tick(); await c.worker.tick();
        assert.equal(c.sent.length, 5);
    },
    async 'الربط من الموقع: يفتح نافذة مرة واحدة ثم يفعّل المنصة بدون نشر'() {
        let out = true;
        const c = setup({ posts: [], config: { linkedin: undefined }, behave: { session: () => { if (out) throw new BlockedError('دخول', 'u'); } } });
        c.owner.auto_reply_config.local_social = { requests: { linkedin: { action: 'connect', at: 't1', companyUrl: 'u', pageName: 'رسلان' } } };
        c.config.twitter.enabled = false;
        await c.worker.tick(); await new Promise(r => setTimeout(r, 1200)); await c.worker.tick();
        assert.equal(c.windows, 1); assert.ok(!c.config.linkedin?.enabled);
        out = false; c.closeWindow(); await settle(); await c.worker.tick(); await c.make().tick();
        assert.equal(c.windows, 1); assert.equal(c.config.linkedin.enabled, true); assert.equal(c.sent.length, 0);
        const cfg = c.owner.auto_reply_config;
        assert.equal(cfg.local_social.accounts.linkedin.status, 'connected'); assert.equal(cfg.keep, 1);
        cfg.local_social.requests.linkedin = { action: 'off', at: 't2' };
        await c.worker.tick();
        assert.equal(c.config.linkedin.enabled, false);
        c.owner.auto_reply_config.local_social.requests.linkedin = { action: 'connect', at: 't3', companyUrl: 'u', pageName: 'رسلان' };
        await c.worker.tick(); await new Promise(r => setTimeout(r, 1200));
        assert.equal(c.windows, 1); assert.equal(c.config.linkedin.enabled, true); // الجلسة سليمة: بدون نافذة
    },
    async 'فشل الربط لا يفعّل المنصة'() {
        const c = setup({ posts: [], config: { twitter: undefined }, behave: { session: () => { throw new BlockedError('دخول', 'u'); } } });
        c.owner.auto_reply_config.local_social = { requests: { twitter: { action: 'connect', at: 't1' } } };
        await c.worker.tick(); await new Promise(r => setTimeout(r, 1200)); c.closeWindow(); await settle(); await c.worker.tick();
        assert.ok(!c.config.twitter?.enabled); assert.equal(c.owner.auto_reply_config.local_social.accounts.twitter.status, 'error');
    },
    async 'لا ينشر بعد فوات 36 ساعة'() {
        const c = setup({ posts: [{}] });
        c.time = new Date('2026-12-29T10:00:00Z'); await c.worker.tick();
        assert.equal(c.sent.length, 0); assert.equal(c.status(), 'expired');
    },
    async 'التحقق: يتوقف وينبه، وبعد قفل النافذة يكمل'() {
        let blocked = true;
        const c = setup({ posts: [{}], behave: { session: () => { if (blocked) throw new BlockedError('تحقق', 'u'); } } });
        await c.worker.tick(); await c.worker.tick();
        assert.equal(c.windows, 1); assert.equal(c.notes.length, 1); assert.equal(c.sent.length, 0);
        blocked = false; c.closeWindow(); await settle();
        assert.equal(c.sent.length, 1); assert.ok(c.notes.some(n => n.includes('رجع يعمل')));
    },
    async 'التحقق لم يُحل: يبقى متوقفًا، و«تم الحل» يفتح النافذة ثانية'() {
        const c = setup({ posts: [{}], behave: { session: () => { throw new BlockedError('تحقق', 'u'); } } });
        await c.worker.tick(); c.closeWindow(); await settle();
        assert.equal(c.windows, 1);
        await c.worker.solved();
        assert.equal(c.windows, 2); assert.equal(c.sent.length, 0);
    },
    async 'تحقق بعد الضغط على نشر والمنشور نزل: لا يتكرر'() {
        const c = setup({ posts: [{}], behave: { submit: x => { x.sent.push('نزل'); throw new BlockedError('تحقق', 'u'); }, find: () => ({ state: 'found', url: 'https://x.com/i/status/9' }) } });
        await c.worker.tick(); c.closeWindow(); await settle();
        assert.equal(c.sent.length, 1); assert.equal(c.status(), 'published');
    },
    async 'تحقق بعد الضغط والمنشور لم ينزل: يعيد مرة واحدة'() {
        let first = true;
        const c = setup({ posts: [{}], behave: { submit: () => { if (first) { first = false; throw new BlockedError('تحقق', 'u'); } }, find: () => ({ state: 'absent' }) } });
        await c.worker.tick(); c.closeWindow(); await settle();
        assert.equal(c.sent.length, 1); assert.equal(c.status(), 'published');
    },
    async 'نتيجة غير معروفة: يطلب المراجعة ولا يعيد النشر'() {
        const c = setup({ posts: [{}], behave: { submit: x => { x.sent.push('?'); return null; } } });
        await c.worker.tick(); await c.worker.tick();
        assert.equal(c.sent.length, 1); assert.equal(c.status(), 'needs_review');
    },
    async 'خطأ مؤقت: 3 محاولات بينها 10 دقائق ثم إشعار'() {
        let n = 0;
        const c = setup({ posts: [{}], behave: { compose: () => { n++; throw new Error('شبكة'); } } });
        await c.worker.tick(); await c.worker.tick();
        assert.equal(n, 1);
        for (let i = 0; i < 4; i++) { c.time = new Date(c.time.getTime() + 11 * 60000); await c.worker.tick(); }
        assert.equal(n, 3); assert.equal(c.status(), 'failed');
    },
    async 'رفض صريح من المنصة: فشل بدون إعادة'() {
        const c = setup({ posts: [{}], behave: { submit: () => { throw Object.assign(new FatalError('مكرر'), { notPosted: true }); } } });
        await c.worker.tick(); await c.worker.tick();
        assert.equal(c.status(), 'failed'); assert.equal(c.notes.length, 1);
    },
    async 'حدود طول النص'() {
        assert.equal(auth.xLength('مرحبا https://raslans.net/very/long 🚀'), 6 + 23 + 1 + 2);
        assert.ok(auth.validateLocalPost({ platforms: ['twitter'], content: 'ا'.repeat(281) }));
        assert.equal(auth.validateLocalPost({ platforms: ['twitter'], content: 'ا'.repeat(281), customCaptions: { twitter: 'قصير' } }), null);
        assert.equal(auth.validateLocalPost({ platforms: ['facebook'], content: 'ا'.repeat(9000) }), null);
    }
};

(async () => {
    let failed = 0;
    for (const [name, fn] of Object.entries(tests)) {
        try { await fn(); console.log('✅ ' + name); } catch (e) { failed++; console.log('❌ ' + name + '\n   ' + e.message); }
    }
    console.log(`\n${Object.keys(tests).length - failed}/${Object.keys(tests).length}`);
    process.exitCode = failed ? 1 : 0;
})();
