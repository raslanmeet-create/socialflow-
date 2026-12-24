// node chatbot/test.js
const assert = require('assert');
const crypto = require('crypto');
const express = require('express');
const { classify, reply, facts } = require('./engine');
const { createChatbot } = require('./index');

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
    const sent = []; let comments = 0;
    const bot = createChatbot({ send: async (id, r) => { if (id === 'boom') throw new Error('فشل مقصود'); sent.push([id, r]); } });
    const app = express();
    app.use(express.json({ verify: (req, res, buf) => { req.rawBody = buf; } }));
    app.use('/api/chatbot', bot.router); app.post('/w', bot.tap); app.post('/w', (req, res) => { comments++; res.send('EVENT_RECEIVED'); });
    const srv = app.listen(0); const base = `http://127.0.0.1:${srv.address().port}`;
    let k = 0;
    const post = async (ev, { sig, page = 'P', body } = {}) => {
        const raw = JSON.stringify(body || { object: 'page', entry: [{ id: page, messaging: [ev] }] });
        const before = comments;
        const r = await fetch(base + '/w', { method: 'POST', body: raw, headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig || 'sha256=' + crypto.createHmac('sha256', 'S').update(raw).digest('hex') } });
        assert(r.status === 200 && comments === before + 1, 'بوت التعليقات لازم يستلم كل حدث');
    };
    const msg = (id, text, extra = {}) => ({ sender: { id }, recipient: { id: 'P' }, timestamp: ++k, message: { mid: 'm' + k, text, ...extra } });
    const echo = (to, app_id) => ({ sender: { id: 'P' }, recipient: { id: to }, timestamp: ++k, message: { mid: 'e' + k, text: 'x', is_echo: true, app_id } });
    const ok = (c, m) => { assert(c, m); n++; };
    delete process.env.CHATBOT_MODE; delete process.env.CHATBOT_TEST_IDS;
    Object.assign(process.env, { CHATBOT_PAGE_ID: 'P', CHATBOT_APP_SECRET: 'S', CHATBOT_APP_ID: '9' });

    ok((await (await fetch(base + '/api/chatbot/status')).json()).mode === 'draft', 'الافتراضي draft');
    await post(msg('u1', 'بكام')); ok(!sent.length, 'draft لا يرسل');
    process.env.CHATBOT_MODE = 'on'; await post(msg('u1', 'بكام')); ok(!sent.length, 'قيمة غير معروفة = draft');
    process.env.CHATBOT_MODE = 'test'; await post(msg('u1', 'بكام')); ok(!sent.length, 'test لا يرد على غير المختبرين');
    process.env.CHATBOT_TEST_IDS = 'u1'; await post(msg('u1', 'بكام')); ok(sent.length === 1 && /الرد الآلي/.test(sent[0][1].text), 'يعرف نفسه');
    delete process.env.CHATBOT_APP_SECRET;
    await post(msg('u1', 'المواعيد'), { sig: 'x' }); ok(sent.length === 2, 'الاختبار يشتغل من غير سر');
    await post(msg('u9', 'المواعيد'), { sig: 'x' }); ok(sent.length === 2, 'ومن غير سر لا يرد على غير المختبرين');
    process.env.CHATBOT_MODE = 'live'; await post(msg('u1', 'بكام'), { sig: 'x' }); ok(sent.length === 2, 'live من غير سر لا يرد');
    sent.pop(); process.env.CHATBOT_APP_SECRET = 'S';
    await post(msg('u2', 'hi'), { sig: 'sha256=bad' }); ok(sent.length === 1, 'توقيع خطأ لا يرسل');
    await post(msg('u2', 'hi'), { page: 'OTHER' }); ok(sent.length === 1, 'صفحة تانية تتجاهل');
    const same = msg('u2', 'المواعيد'); await post(same); await post(same); ok(sent.length === 2, 'منع التكرار');
    await post(msg('u2', 'موظف')); await post(msg('u2', 'بكام')); ok(sent.length === 3, 'يسكت بعد التحويل');
    await post(echo('u3', 263902037430900)); await post(msg('u3', 'بكام')); ok(sent.length === 3, 'يسكت لما موظف يرد');
    await post(echo('u4', 9)); await post(msg('u4', 'بكام')); ok(sent.length === 4, 'رسالة بوت التعليقات لا توقفه');
    await post(msg('u5', undefined, { attachments: [{ type: 'image' }] })); ok(sent[4][1].intent === 'file', 'الملفات');
    await post(msg('boom', 'بكام')); ok(sent.length === 5, 'فشل الإرسال لا يوقف التعليقات');
    for (const body of [{ entry: null }, { object: 'page', entry: [null, { id: 'P', messaging: [null] }] }, { object: 'page', entry: [{ id: 'P', changes: [{ field: 'feed', value: {} }] }] }]) { await post(null, { body }); n++; }
    ok(sent.length === 5, 'التعليقات لا تشغل بوت الرسائل');
    srv.close(); console.log(`نجح ${n} فحص`);
})().catch((e) => { console.error(e); process.exit(1); });
