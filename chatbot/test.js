// node chatbot/test.js
const assert = require('assert');
const crypto = require('crypto');
const express = require('express');
const { classify, reply, facts } = require('./engine');
const { createChatbot, chunks } = require('./index');
const launch = require('./launch.json');

const cases = {
    human: ['عايز اكلم موظف', 'عندي شكوى', 'can I talk to someone', 'عايز استرداد فلوسي'],
    lead: ['احمد 01012345678 مطعم', 'رقمي ٠١١٢٣٤٥٦٧٨٩', '+201012345678', '010 1234 5678', '+966512345678'],
    consult: ['عايز احجز استشارة', 'I want a consultation'], packages: ['الباقات بكام', 'السعر كام', 'how much is it', 'ايه الباقات'],
    'service:VERIFY': ['عايز اوثق حسابي الاعلاني', 'توثيق ميتا بكام'], 'service:WEB': ['بكام تصميم موقع', 'عايز متجر الكتروني', 'I need a website'],
    'service:SEO': ['عايز سيو', 'SEO'], 'service:GOOGLE': ['اعلانات جوجل'], 'service:META': ['عايز اعمل اعلان ممول', 'facebook ads'], 'service:MAPS': ['نشاطي مش ظاهر على الخرائط'],
    'service:SOCIAL': ['ادارة صفحات', 'social media'], 'service:DESIGN': ['محتاج لوجو', 'تصميم بوست'], 'service:VIDEO': ['تصوير ريلز'], 'service:PR': ['نشر مقال صحفي'],
    hours: ['مواعيدكم ايه', 'فاتحين الجمعة؟'], location: ['العنوان فين'], contact: ['رقم الواتس كام'], work: ['عايز اشوف اعمالكم'], services: ['بتقدموا ايه', 'خدماتكم'],
    hello: ['السلام عليكم', 'hi'], thanks: ['شكرا'], unknown: ['تمام', 'asdf', 'history']
};
let n = 0;
for (const [want, l] of Object.entries(cases)) for (const t of l) { assert.strictEqual(classify(t), want, `"${t}" -> ${classify(t)} (المتوقع ${want})`); n++; }
const payloads = ['GET_STARTED', 'SERVICES', 'PACKAGES', 'CONSULT', 'WORK', 'CONTACT', 'HUMAN', 'XX', 'INTRO', 'CONSTRUCTOR', 'SERVICE_XX', ...facts.services.map((s) => 'SERVICE_' + s.id)];
for (const l of ['ar', 'en']) for (const p of payloads) {
    const r = reply({ payload: `${p}|${l}`, lang: l, first: true });
    assert(r.text && r.text.length < 2000 && !/undefined|جابر|gaber/i.test(r.text), p);
    assert(r.buttons.length <= 13); r.buttons.forEach((b) => assert(b.title.length <= 20, b.title)); n++;
}

(async () => {
    launch.testers = { facebook: ['u1'], instagram: ['g1'] };
    launch.consoleKeySha256 = crypto.createHash('sha256').update('k').digest('hex');
    const sent = []; let comments = 0; const meta = new Map();
    // ميتا وهمية: تعرف الرسائل الحقيقية وتستقبل الإرسال
    const fetchImpl = async (url, o) => {
        const p = decodeURIComponent(new URL(url).pathname.split('/').pop());
        const out = (status, d) => ({ ok: status < 400, status, json: async () => d });
        assert(o.headers.authorization === 'Bearer T' && !url.includes('Bearer'));
        if (o.method === 'POST') { const b = JSON.parse(o.body); if (b.recipient.id === 'boom') return out(400, { error: { message: 'فشل مقصود' } }); sent.push(b); return out(200, { message_id: 'out' + sent.length }); }
        if (url.includes('/conversations')) return out(200, { data: [{ participants: { data: [{ id: 'u1', name: 'Tester' }, { id: 'P', name: 'Page' }] }, messages: { data: [{ id: 'b', message: 'two', from: { id: 'P' }, created_time: 'x' }, { id: 'a', message: 'one', from: { id: 'u1' }, created_time: 'x' }] } }] });
        if (p === 'P') return out(200, { id: 'P', name: 'Page', instagram_business_account: { id: 'G', username: 'ig' } });
        return meta.has(p) ? out(200, meta.get(p)) : out(400, { error: { message: 'not found' } });
    };
    const bot = createChatbot({ getToken: async () => 'T', fetchImpl });
    const app = express();
    app.use(express.json({ verify: (req, res, buf) => { req.rawBody = buf; } }));
    app.use('/api/chatbot', bot.router); app.post('/w', bot.tap); app.post('/w', (req, res) => { comments++; res.send('EVENT_RECEIVED'); });
    const srv = app.listen(0); const base = `http://127.0.0.1:${srv.address().port}`;
    let k = 0;
    const post = async (ev, { sig, page = 'P', object = 'page', body } = {}) => {
        const raw = JSON.stringify(body || { object, entry: [{ id: page, messaging: [ev] }] });
        const before = comments;
        const r = await fetch(base + '/w', { method: 'POST', body: raw, headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig || 'sha256=' + crypto.createHmac('sha256', 'S').update(raw).digest('hex') } });
        assert(r.status === 200 && comments === before + 1, 'بوت التعليقات لازم يستلم كل حدث');
    };
    const msg = (id, text, extra = {}, real = true) => { const mid = 'm' + ++k; if (real) meta.set(mid, { from: { id }, message: text || '' }); return { sender: { id }, recipient: { id: 'P' }, timestamp: k, message: { mid, text, ...extra } }; };
    const echo = (to, app_id) => { const mid = 'e' + ++k; meta.set(mid, { from: { id: 'P' } }); return { sender: { id: 'P' }, recipient: { id: to }, timestamp: k, message: { mid, text: 'x', is_echo: true, app_id } }; };
    const ok = (c, m) => { assert(c, m); n++; };
    const last = () => sent[sent.length - 1]?.message.text || '';
    delete process.env.CHATBOT_TEST_IDS; delete process.env.CHATBOT_APP_SECRET;
    Object.assign(process.env, { CHATBOT_MODE: 'draft', CHATBOT_PAGE_ID: 'P', CHATBOT_IG_ID: 'G', CHATBOT_APP_ID: '9' });

    ok((await (await fetch(base + '/api/chatbot/status')).json()).mode === 'draft', 'draft');
    await post(msg('u1', 'بكام')); ok(!sent.length, 'draft لا يرسل');
    process.env.CHATBOT_MODE = 'on'; await post(msg('u1', 'بكام')); ok(!sent.length, 'قيمة غير معروفة = draft');
    process.env.CHATBOT_MODE = 'test'; await post(msg('u9', 'بكام')); ok(!sent.length, 'test لا يرد على غير المختبرين');
    await post(msg('u1', 'بكام')); ok(sent.length === 1 && /الرد الآلي/.test(last()), 'يعرف نفسه');
    process.env.CHATBOT_MODE = 'live';
    await post(msg('u2', 'hi', {}, false)); ok(sent.length === 1, 'رسالة ميتا ماتعرفهاش لا يرد عليها');
    const stolen = msg('u2', 'hi'); stolen.sender.id = 'u7'; await post(stolen); ok(sent.length === 1, 'رسالة منسوبة لحد تاني لا يرد عليها');
    process.env.CHATBOT_APP_SECRET = 'S';
    await post(msg('u2', 'hi'), { sig: 'sha256=bad' }); ok(sent.length === 1, 'توقيع خطأ لا يرسل');
    await post(msg('u2', 'hi', {}, false)); ok(sent.length === 2, 'توقيع صحيح يكفي');
    delete process.env.CHATBOT_APP_SECRET;
    await post(msg('u2', 'hi'), { page: 'OTHER' }); ok(sent.length === 2, 'صفحة تانية تتجاهل');
    const same = msg('u2', 'المواعيد'); await post(same); await post(same); ok(sent.length === 3, 'منع التكرار');
    await post(msg('u2', 'موظف')); await post(msg('u2', 'بكام')); ok(sent.length === 4, 'يسكت بعد التحويل');
    await post(echo('u3', 263902037430900)); await post(msg('u3', 'بكام')); ok(sent.length === 4, 'يسكت لما موظف يرد');
    await post(echo('u4', 9)); await post(msg('u4', 'بكام')); ok(sent.length === 5, 'رسالة بوت التعليقات لا توقفه');
    await post(msg('u5', undefined, { attachments: [{ type: 'image' }] })); ok(/وصل الملف/.test(last()), 'الملفات');
    await post(msg('boom', 'بكام')); ok(sent.length === 6, 'فشل الإرسال لا يوقف التعليقات');

    const ig = { page: 'G', object: 'instagram' };
    await post(msg('g5', 'الباقات'), ig);
    const got = sent.filter((s) => s.recipient.id === 'g5');
    ok(got.length && got.every((s) => Buffer.byteLength(s.message.text) <= 1000 && !s.message.metadata) && got.at(-1).message.quick_replies && /Authority/.test(got.map((s) => s.message.text).join()), 'إنستجرام: التقسيم والأزرار');
    let c = sent.length; await post(msg('g5', 'بكام'), { page: 'P', object: 'instagram' }); ok(sent.length === c, 'رقم حساب خطأ');
    process.env.CHATBOT_MODE = 'test'; await post(msg('u1', 'hi'), ig); ok(sent.length === c, 'مختبر فيسبوك مش مختبر إنستجرام');
    await post(msg('g1', 'hi'), ig); ok(sent.length === c + 1, 'مختبر إنستجرام');

    const con = (path, o = {}) => fetch(base + '/api/chatbot/console' + path, { method: o.body ? 'POST' : 'GET', body: o.body && JSON.stringify(o.body), headers: { 'content-type': 'application/json', 'x-console-key': o.key ?? 'k' } });
    ok((await con('/assets', { key: 'bad' })).status === 401 && (await con('/assets', { key: '' })).status === 401, 'مفتاح خطأ');
    ok((await (await con('/assets')).json()).assets.length === 2, 'الأصول');
    const th = await (await con('/thread?platform=facebook')).json(); ok(th.messages[0].text === 'one' && !th.messages[0].out && th.messages[1].out && th.contact.name === 'Tester', 'المحادثة');
    c = sent.length; ok((await (await con('/send', { body: { platform: 'facebook', text: 'Hello', to: 'u2' } })).json()).ok && sent[c].recipient.id === 'u1', 'الشاشة ترسل للمختبر فقط');
    await con('/automation', { body: { platform: 'facebook', on: false } }); c = sent.length; await post(msg('u1', 'بكام')); ok(sent.length === c, 'إيقاف الرد الآلي');
    await con('/automation', { body: { platform: 'facebook', on: true } }); await post(msg('u1', 'بكام')); ok(sent.length === c + 1, 'تشغيل الرد الآلي');
    ok((await con('/send', { body: { platform: 'facebook', text: ' ' } })).status === 400 && (await con('/thread?platform=x')).status === 400, 'مدخلات خطأ');

    c = sent.length;
    for (const body of [{ entry: null }, { object: 'page', entry: [null, { id: 'P', messaging: [null] }] }, { object: 'page', entry: [{ id: 'P', changes: [{ field: 'feed', value: {} }] }] }, { object: 'instagram', entry: [{ id: 'G', changes: [{ field: 'comments', value: { id: '1', text: 'x' } }] }] }]) { await post(null, { body }); n++; }
    ok(sent.length === c, 'التعليقات لا تشغل بوت الرسائل');
    ok(chunks('ا'.repeat(400) + '\n' + 'ب'.repeat(400), 950).length === 2, 'تقسيم');
    srv.close(); console.log(`نجح ${n} فحص`);
})().catch((e) => { console.error(e); process.exit(1); });
