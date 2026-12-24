// شات بوت رسائل ماسنجر وإنستجرام لصفحة رسلان للتسويق. لا يغير أي حاجة في بوت الرد على التعليقات.
// الوضع الافتراضي من launch.json، وأي قيمة غير معروفة = draft (لا يرسل أي رسالة).
//   CHATBOT_MODE=draft  مقفول   |   test  يرد على المختبرين فقط   |   live  يرد على الجميع
const express = require('express');
const crypto = require('crypto');
const { reply } = require('./engine');
const launch = require('./launch.json');

const MARK = 'raslan-chatbot';
const PAUSE_MS = 12 * 3600 * 1000;   // مدة سكوت البوت بعد التحويل لموظف
const FIRST_MS = 24 * 3600 * 1000;   // إعادة التعريف بأنه رد آلي بعد يوم من آخر رسالة
const PLATFORMS = ['facebook', 'instagram'];

const env = (k) => (process.env[k] || '').trim();
const conf = () => {
    const ids = env('CHATBOT_TEST_IDS').split(',').map((s) => s.trim()).filter(Boolean);
    return {
        mode: ['test', 'live'].find((m) => m === (env('CHATBOT_MODE') || launch.mode)) || 'draft',
        pageId: env('CHATBOT_PAGE_ID') || '1036372629556993',   // صفحة رسلان للتسويق
        igId: env('CHATBOT_IG_ID') || '17841439656746504',      // حساب raslan_marketing المربوط بالصفحة
        appId: env('CHATBOT_APP_ID') || '964081959877943',      // تطبيق SocialBot Pro
        secret: env('CHATBOT_APP_SECRET'),
        testers: ids.length ? { facebook: ids, instagram: ids } : launch.testers,
        version: env('CHATBOT_GRAPH_VERSION') || 'v24.0'
    };
};

const key = (platform, id) => (platform === 'instagram' ? `ig:${id}` : id);

function validSignature(raw, header, secret) {
    if (!secret || !header || !Buffer.isBuffer(raw)) return false;
    const a = Buffer.from(header);
    const b = Buffer.from('sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex'));
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// إنستجرام يقبل 1000 بايت للرسالة: التقسيم عند نهايات السطور
function chunks(text, max) {
    const out = [];
    let cur = '';
    for (const line of text.split('\n')) {
        const next = cur ? `${cur}\n${line}` : line;
        if (cur && Buffer.byteLength(next) > max) { out.push(cur.trim()); cur = line; } else cur = next;
    }
    out.push(cur.trim());
    return out.filter(Boolean);
}

function createChatbot({ db = null, getToken = async () => null, fetchImpl = fetch } = {}) {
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

    async function graph(c, path, body) {
        const token = await getToken(c.pageId);
        if (!token) throw new Error('لا يوجد توكن للصفحة');
        const res = await fetchImpl(`https://graph.facebook.com/${c.version}/${path}`, {
            method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(9000),
            headers: { authorization: `Bearer ${token}`, ...(body && { 'content-type': 'application/json' }) },
            body: body && JSON.stringify(body)
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok || d.error) throw new Error(d.error?.message || `Graph ${res.status}`);
        return d;
    }

    // نفس نقطة الإرسال للمنصتين: توكن الصفحة ورقم الصفحة، والمستلم رقم ماسنجر أو إنستجرام
    async function sendText(c, platform, to, text, buttons = []) {
        const ig = platform === 'instagram';
        const parts = chunks(text, ig ? 950 : 1900);
        let last;
        for (const [i, part] of parts.entries()) {
            const message = { text: part, ...(!ig && { metadata: MARK }) };
            if (buttons.length && i === parts.length - 1) message.quick_replies = buttons.map((b) => ({ content_type: 'text', ...b }));
            last = await graph(c, `${c.pageId}/messages`, { recipient: { id: to }, messaging_type: 'RESPONSE', message });
        }
        return last;
    }

    // من غير سر التطبيق: نسأل ميتا عن الرسالة نفسها، فالأحداث المزيفة لا تعدي
    async function confirm(c, ev) {
        const mid = ev.message?.mid || ev.postback?.mid;
        if (!mid || !/^[\w=+/.:-]+$/.test(mid)) return false;
        const m = await graph(c, `${encodeURIComponent(mid)}?fields=from,message`);
        if (String(m.from?.id || '') !== String(ev.sender?.id || '-')) return false;
        if (ev.message && typeof m.message === 'string') ev.message.text = m.message;
        return true;
    }

    async function handle(ev, c, platform, signed, now = Date.now()) {
        const m = ev.message;
        const self = platform === 'instagram' ? c.igId : c.pageId;
        const testers = c.testers[platform] || [];
        if (m?.is_echo) {
            // موظف رد بنفسه من صندوق الرسائل: البوت يسكت في المحادثة دي
            // رسائل التطبيق نفسه (البوت ده وبوت التعليقات) لا تعتبر رد موظف
            const to = ev.recipient?.id;
            if (c.mode === 'live' && to && m.app_id && String(m.app_id) !== c.appId && m.metadata !== MARK && (signed || await confirm(c, ev))) await store.set(key(platform, to), { last: now, pausedUntil: now + PAUSE_MS });
            return 'echo';
        }
        const from = ev.sender?.id;
        if (!from || from === self || (!m && !ev.postback) || m?.is_deleted) return 'ignored';
        if (c.mode === 'test' && !testers.includes(from)) return 'not-tester';
        if (!signed && !(await confirm(c, ev))) return 'unverified';
        const mid = m?.mid || ev.postback?.mid || `${from}:${ev.timestamp}`;
        if (!(await store.claim(mid))) return 'duplicate';

        const id = key(platform, from);
        const t = await store.get(id);
        const payload = m?.quick_reply?.payload || ev.postback?.payload || '';
        const lang = payload.split('|')[1];
        const r = reply({ text: m?.text || '', payload, attachment: !!m?.attachments?.length, lang: ['ar', 'en'].includes(lang) ? lang : undefined, first: !t || now - t.last > FIRST_MS });
        // أثناء متابعة الموظف البوت ساكت
        if (t?.pausedUntil > now) return 'paused';
        await sendText(c, platform, from, r.text, r.buttons);
        await store.set(id, { last: now, pausedUntil: r.handoff ? now + PAUSE_MS : 0 });
        return r.intent;
    }

    // خطوة مستقلة قبل معالج التعليقات على نفس الويبهوك. دايمًا تكمل لبوت التعليقات، حتى لو حصل خطأ هنا.
    async function tap(req, res, next) {
        try {
            const c = conf();
            const platform = { page: 'facebook', instagram: 'instagram' }[req.body?.object];
            const entries = c.mode !== 'draft' && platform && Array.isArray(req.body.entry) ? req.body.entry : [];
            const own = platform === 'instagram' ? c.igId : c.pageId;
            const events = entries.filter((e) => String(e?.id) === own).flatMap((e) => (Array.isArray(e.messaging) ? e.messaging : [])).filter(Boolean);
            const signed = events.length > 0 && !!c.secret && validSignature(req.rawBody, req.get('x-hub-signature-256'), c.secret);
            if (events.length && c.secret && !signed) console.warn('[Chatbot] توقيع غير صحيح، تم تجاهل الرسائل.');
            else for (const ev of events) {
                try { await handle(ev, c, platform, signed); } catch (e) { console.error('[Chatbot]', e.message); }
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
        res.json({ success: true, mode: c.mode, checks: { token: !!(await getToken(c.pageId).catch(() => null)), tables } });
    });

    // تجربة الردود من اللوحة فقط، بدون إرسال أي حاجة لميتا
    router.post('/preview', express.json({ limit: '10kb' }), (req, res) => {
        const text = String(req.body?.text || '').slice(0, 1000);
        const payload = String(req.body?.payload || '').slice(0, 50);
        const lang = payload.split('|')[1];
        res.json({ success: true, ...reply({ text, payload, lang: ['ar', 'en'].includes(lang) ? lang : undefined, first: !!req.body?.first }) });
    });

    // شاشة inbox.html: تتعامل مع محادثات المختبرين المحددين في launch.json فقط، ولا تعرض أي عميل
    const desk = express.Router();
    desk.use(express.json({ limit: '10kb' }), (req, res, next) => {
        const given = crypto.createHash('sha256').update(String(req.get('x-console-key') || '')).digest('hex');
        if (!launch.consoleKeySha256 || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(launch.consoleKeySha256))) return res.status(401).json({ error: 'The access key is not correct.' });
        const platform = req.query.platform || req.body?.platform || 'facebook';
        if (!PLATFORMS.includes(platform)) return res.status(400).json({ error: 'Unknown channel.' });
        req.platform = platform;
        req.tester = launch.testers[platform][0] || '';
        next();
    });
    const run = (fn) => async (req, res) => {
        try { res.json(await fn(req, conf())); } catch (e) { res.status(e.status || 502).json({ error: e.message }); }
    };
    const need = (req) => { if (!req.tester) throw Object.assign(new Error('No test contact is set for this channel yet.'), { status: 409 }); };
    desk.get('/assets', run(async (req, c) => {
        const p = await graph(c, `${c.pageId}?fields=name,picture{url},instagram_business_account{id,username,profile_picture_url}`);
        const ig = p.instagram_business_account;
        return { mode: c.mode, assets: [{ platform: 'facebook', id: p.id, name: p.name, picture: p.picture?.data?.url || '' }, ...(ig ? [{ platform: 'instagram', id: ig.id, name: `@${ig.username}`, picture: ig.profile_picture_url || '' }] : [])] };
    }));
    desk.get('/thread', run(async (req, c) => {
        need(req);
        const d = await graph(c, `${c.pageId}/conversations?platform=${req.platform === 'instagram' ? 'instagram' : 'messenger'}&user_id=${req.tester}&fields=participants,messages.limit(20){id,message,from,created_time}`);
        const conv = d.data?.[0];
        const who = conv?.participants?.data?.find((p) => p.id === req.tester);
        const t = await store.get(key(req.platform, req.tester));
        return {
            contact: { id: req.tester, name: who?.name || (who?.username ? `@${who.username}` : 'Test contact') },
            automated: !(t?.pausedUntil > Date.now()),
            messages: (conv?.messages?.data || []).map((m) => ({ id: m.id, text: m.message || '[attachment]', at: m.created_time, out: m.from?.id !== req.tester })).reverse()
        };
    }));
    desk.post('/send', run(async (req, c) => {
        need(req);
        const text = String(req.body?.text || '').trim().slice(0, 900);
        if (!text) throw Object.assign(new Error('Write a message first.'), { status: 400 });
        return { ok: true, id: (await sendText(c, req.platform, req.tester, text)).message_id };
    }));
    desk.post('/automation', run(async (req) => {
        need(req);
        const on = !!req.body?.on;
        await store.set(key(req.platform, req.tester), { last: Date.now(), pausedUntil: on ? 0 : Date.now() + PAUSE_MS });
        return { ok: true, automated: on };
    }));
    router.use('/console', desk);

    return { router, tap };
}

module.exports = { createChatbot, validSignature, chunks };
