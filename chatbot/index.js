// شات بوت رسائل ماسنجر لصفحة رسلان للتسويق. لا يغير أي حاجة في بوت الرد على التعليقات.
// الوضع الافتراضي من launch.json، وأي قيمة غير معروفة = draft (لا يرسل أي رسالة).
//   CHATBOT_MODE=draft  مقفول   |   test  يرد على CHATBOT_TEST_IDS فقط   |   live  يرد على الجميع
const express = require('express');
const crypto = require('crypto');
const { reply } = require('./engine');
const launch = require('./launch.json');

const MARK = 'raslan-chatbot';
const PAUSE_MS = 12 * 3600 * 1000;   // مدة سكوت البوت بعد التحويل لموظف
const FIRST_MS = 24 * 3600 * 1000;   // إعادة التعريف بأنه رد آلي بعد يوم من آخر رسالة

const env = (k) => (process.env[k] || '').trim();
const conf = () => ({
    mode: ['test', 'live'].find((m) => m === (env('CHATBOT_MODE') || launch.mode)) || 'draft',
    pageId: env('CHATBOT_PAGE_ID') || '1036372629556993', // صفحة رسلان للتسويق
    appId: env('CHATBOT_APP_ID') || '964081959877943',   // تطبيق SocialBot Pro
    secret: env('CHATBOT_APP_SECRET'),
    testers: (env('CHATBOT_TEST_IDS') || launch.testers.join(',')).split(',').map((s) => s.trim()).filter(Boolean),
    version: env('CHATBOT_GRAPH_VERSION') || 'v24.0'
});

function validSignature(raw, header, secret) {
    if (!secret || !header || !Buffer.isBuffer(raw)) return false;
    const a = Buffer.from(header);
    const b = Buffer.from('sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex'));
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function createChatbot({ db = null, send, getToken = async () => null } = {}) {
    // حالة المحادثات: لا نحفظ نص الرسائل، فقط رقم المحادثة ومواعيدها
    const memory = new Map();
    const seen = new Set();
    const store = {
        async claim(mid) {
            if (seen.has(mid)) return false;
            seen.add(mid);
            if (seen.size > 3000) seen.delete(seen.values().next().value);
            if (!db) return true;
            const { error } = await db.from('chatbot_messages').insert({ mid });
            if (error && error.code !== '23505') throw new Error('chatbot_messages: ' + error.message);
            return !error;
        },
        async get(psid) {
            if (!db) return memory.get(psid) || null;
            const { data, error } = await db.from('chatbot_threads').select('last_at,paused_until').eq('psid', psid).maybeSingle();
            if (error) throw new Error('chatbot_threads: ' + error.message);
            return data && { last: Date.parse(data.last_at), pausedUntil: data.paused_until ? Date.parse(data.paused_until) : 0 };
        },
        async set(psid, v) {
            if (!db) return void memory.set(psid, v);
            const { error } = await db.from('chatbot_threads').upsert({ psid, last_at: new Date(v.last).toISOString(), paused_until: v.pausedUntil ? new Date(v.pausedUntil).toISOString() : null });
            if (error) throw new Error('chatbot_threads: ' + error.message);
        }
    };

    const deliver = send || (async (psid, r, c) => {
        const token = await getToken(c.pageId);
        if (!token) throw new Error('لا يوجد توكن للصفحة');
        const message = { text: r.text, metadata: MARK };
        if (r.buttons.length) message.quick_replies = r.buttons.map((b) => ({ content_type: 'text', ...b }));
        const res = await fetch(`https://graph.facebook.com/${c.version}/${c.pageId}/messages`, {
            method: 'POST', signal: AbortSignal.timeout(8000),
            headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
            body: JSON.stringify({ recipient: { id: psid }, messaging_type: 'RESPONSE', message })
        });
        if (!res.ok) throw new Error(`Graph ${res.status}: ${(await res.text()).slice(0, 300)}`);
    });

    async function handle(ev, c, now = Date.now()) {
        const m = ev.message;
        if (m?.is_echo) {
            // موظف رد بنفسه من صندوق الرسائل: البوت يسكت في المحادثة دي
            // رسائل التطبيق نفسه (البوت ده وبوت التعليقات) لا تعتبر رد موظف
            if (m.metadata !== MARK && String(m.app_id || '') !== c.appId && ev.recipient?.id && c.mode === 'live') await store.set(ev.recipient.id, { last: now, pausedUntil: now + PAUSE_MS });
            return 'echo';
        }
        const psid = ev.sender?.id;
        if (!psid || psid === c.pageId || (!m && !ev.postback)) return 'ignored';
        if (c.mode === 'test' && !c.testers.includes(psid)) return 'not-tester';
        const mid = m?.mid || ev.postback?.mid || `${psid}:${ev.timestamp}`;
        if (!(await store.claim(mid))) return 'duplicate';

        const t = await store.get(psid);
        const payload = m?.quick_reply?.payload || ev.postback?.payload || '';
        const lang = payload.split('|')[1];
        const r = reply({ text: m?.text || '', payload, attachment: !!m?.attachments?.length, lang: ['ar', 'en'].includes(lang) ? lang : undefined, first: !t || now - t.last > FIRST_MS });
        // أثناء متابعة الموظف البوت ساكت
        if (t?.pausedUntil > now) return 'paused';
        await deliver(psid, r, c);
        await store.set(psid, { last: now, pausedUntil: r.handoff ? now + PAUSE_MS : 0 });
        return r.intent;
    }

    // خطوة مستقلة قبل معالج التعليقات على نفس الويبهوك. دايمًا تكمل لبوت التعليقات، حتى لو حصل خطأ هنا.
    async function tap(req, res, next) {
        try {
            const c = conf();
            const entries = c.mode !== 'draft' && req.body?.object === 'page' && Array.isArray(req.body.entry) ? req.body.entry : [];
            const events = entries.filter((e) => String(e?.id) === c.pageId).flatMap((e) => (Array.isArray(e.messaging) ? e.messaging : []));
            // وضع الاختبار يشتغل من غير سر التطبيق لأنه يرد على المختبرين فقط. وضع live لازم له توقيع صحيح.
            const unsignedTest = c.mode === 'test' && !c.secret;
            if (events.length && !unsignedTest && !validSignature(req.rawBody, req.get('x-hub-signature-256'), c.secret)) console.warn('[Chatbot] توقيع غير صحيح، تم تجاهل الرسائل.');
            else for (const ev of events) {
                try { await handle(ev, c); } catch (e) { console.error('[Chatbot]', e.message); }
            }
        } catch (e) { console.error('[Chatbot]', e.message); }
        next();
    }

    const router = express.Router();

    // الحالة للوحة: لا ترجع أي قيمة سرية
    router.get('/status', async (req, res) => {
        const c = conf();
        let tables = false;
        if (db) {
            const rs = await Promise.all([db.from('chatbot_threads').select('psid').limit(1), db.from('chatbot_messages').select('mid').limit(1)]).catch(() => [{ error: true }]);
            tables = rs.every((r) => !r.error);
        }
        res.json({ success: true, mode: c.mode, checks: { token: !!(await getToken(c.pageId).catch(() => null)), secret: !!c.secret, tables } });
    });

    // تجربة الردود من اللوحة فقط، بدون إرسال أي حاجة لميتا
    router.post('/preview', express.json({ limit: '10kb' }), (req, res) => {
        const text = String(req.body?.text || '').slice(0, 1000);
        const payload = String(req.body?.payload || '').slice(0, 50);
        const lang = payload.split('|')[1];
        res.json({ success: true, ...reply({ text, payload, lang: ['ar', 'en'].includes(lang) ? lang : undefined, first: !!req.body?.first }) });
    });

    return { router, tap };
}

module.exports = { createChatbot, validSignature };
