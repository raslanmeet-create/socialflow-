// نشر الفيديو على يوتيوب من السيرفر مباشرة (YouTube Data API)، بدون جهاز صاحب المنصة.
// الربط محفوظ مشفرًا في Supabase، ويستخدم نفس تطبيق Google ونفس رابط الرجوع الخاص بـ Drive.
const crypto = require('crypto');
const { captionFor } = require('./local_social_auth');

const BUCKET = 'bot_sessions';
const SCOPES = ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly'];
const PRIVACY = ['public', 'unlisted', 'private'];
const TITLE_LIMIT = 100;
const DESCRIPTION_BYTES = 5000;
const TAGS_LIMIT = 500;
const HASHTAGS_LIMIT = 15;
const DEFAULT_CATEGORY = '22';
const CATEGORIES = ['1', '2', '10', '15', '17', '19', '20', '22', '23', '24', '25', '26', '27', '28', '29'];
const USER_RE = /^[0-9a-f-]{36}$/i;

class YouTubeError extends Error {}

const wantsYouTube = platforms => Array.isArray(platforms) && platforms.includes('youtube');

// بيانات الفيديو القادمة من الموقع: الحقول المعروفة فقط وكنصوص
function cleanOptions(raw) {
    let o = raw;
    if (typeof o === 'string') { try { o = JSON.parse(o); } catch { o = null; } }
    const text = (v, max) => String(v ?? '').trim().slice(0, max);
    o = o && typeof o === 'object' ? o : {};
    return { channelId: text(o.channelId, 60), title: text(o.title, 300), description: text(o.description, 6000), hashtags: text(o.hashtags, 1000), tags: text(o.tags, 1500), category: text(o.category, 4), privacy: text(o.privacy, 10) };
}

// العنوان المكتوب، وإلا أول سطر من النص. يوتيوب يرفض < و >
// الهاشتاجات تُضاف آخر الوصف، والكلمات المفتاحية حقل منفصل لا يظهر للمشاهد
function videoDetails(post) {
    const clean = t => String(t || '').replace(/[<>]/g, '').trim();
    const text = clean(post.youtube?.description) || clean(captionFor(post, 'youtube'));
    const hashtags = [...new Set(clean(post.youtube?.hashtags).split(/[\s,،#]+/).filter(Boolean).map(h => '#' + h))];
    const description = [text, hashtags.join(' ')].filter(Boolean).join('\n\n');
    const tags = [...new Set(clean(post.youtube?.tags).split(/[,،\n]+/).map(t => t.replace(/^#/, '').trim()).filter(Boolean))];
    const firstLine = text.split('\n').map(l => l.trim()).find(Boolean) || '';
    return {
        title: clean(post.youtube?.title) || Array.from(firstLine).slice(0, TITLE_LIMIT).join(''),
        description, hashtags, tags,
        category: CATEGORIES.includes(post.youtube?.category) ? post.youtube.category : DEFAULT_CATEGORY,
        privacy: PRIVACY.includes(post.youtube?.privacy) ? post.youtube.privacy : 'public'
    };
}

// يرجع رسالة خطأ لو المنشور لا يصلح ليوتيوب، أو null
function validateYouTubePost(post) {
    if (!wantsYouTube(post.platforms)) return null;
    if (!post.mediaUrl || !String(post.mediaType || '').startsWith('video/')) return 'يوتيوب يقبل الفيديو فقط. أرفق فيديو أو ألغِ اختيار يوتيوب.';
    const { title, description, hashtags, tags } = videoDetails(post);
    if (!title) return 'فيديو يوتيوب يحتاج عنوانًا. اكتب العنوان أو نص المنشور.';
    if (title.length > TITLE_LIMIT) return `عنوان يوتيوب طوله ${title.length} والحد ${TITLE_LIMIT}.`;
    if (Buffer.byteLength(description) > DESCRIPTION_BYTES) return 'وصف يوتيوب أطول من المسموح (حوالي 2500 حرف عربي). اكتب وصفًا أقصر في مربع يوتيوب.';
    if (hashtags.length > HASHTAGS_LIMIT) return `هاشتاجات يوتيوب عددها ${hashtags.length} والحد ${HASHTAGS_LIMIT}.`;
    // يوتيوب يحسب الفواصل، وعلامتي تنصيص لكل كلمة مفتاحية فيها مسافة
    const tagsLength = tags.reduce((n, t) => n + t.length + (/\s/.test(t) ? 2 : 0), Math.max(0, tags.length - 1));
    if (tagsLength > TAGS_LIMIT) return `الكلمات المفتاحية طولها ${tagsLength} حرف والحد ${TAGS_LIMIT}.`;
    return null;
}

// السيرفر يوقّع المنشور بعد التأكد من جلسة صاحب المنصة، ولا يرفع أي فيديو توقيعه غير مطابق
function signYouTubePost(post, secret) {
    const { title, description, privacy, tags, category } = videoDetails(post);
    return crypto.createHmac('sha256', 'socialflow-youtube:' + secret)
        .update(JSON.stringify([post.userId || null, title, description, privacy, post.mediaUrl || null, tags, category, post.youtube?.channelId || ''])).digest('hex');
}
function verifyYouTubePost(post, secret) {
    if (!secret || typeof post.youtubeSignature !== 'string') return false;
    const a = Buffer.from(post.youtubeSignature), b = Buffer.from(signYouTubePost(post, secret));
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function createYouTube({ supabase, secret, redirectUri, getApp }) {
    const key = crypto.createHash('sha256').update('socialflow-youtube:' + secret).digest();
    const files = () => supabase.storage.from(BUCKET);
    const userFile = userId => {
        if (!USER_RE.test(String(userId || ''))) throw new YouTubeError('حساب غير صالح.');
        return `youtube_links/${userId}.json`;
    };

    function seal(data) {
        const iv = crypto.randomBytes(12);
        const c = crypto.createCipheriv('aes-256-gcm', key, iv);
        const body = Buffer.concat([c.update(JSON.stringify(data), 'utf8'), c.final()]);
        return JSON.stringify({ iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), body: body.toString('base64') });
    }
    function open(text) {
        const s = JSON.parse(text);
        const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(s.iv, 'base64'));
        d.setAuthTag(Buffer.from(s.tag, 'base64'));
        return JSON.parse(Buffer.concat([d.update(Buffer.from(s.body, 'base64')), d.final()]).toString('utf8'));
    }
    async function read(userId) {
        const { data, error } = await files().download(userFile(userId));
        if (error || !data) return [];
        const saved = open(await data.text());
        return saved.channels || [{ ...saved.channel, refresh_token: saved.refresh_token }]; // الشكل القديم: قناة واحدة
    }
    async function write(userId, channels) {
        const { error } = channels.length
            ? await files().upload(userFile(userId), Buffer.from(seal({ channels })), { upsert: true, contentType: 'application/json', cacheControl: '0' })
            : await files().remove([userFile(userId)]);
        if (error) throw new Error(error.message);
    }

    const mac = text => crypto.createHmac('sha256', key).update(text).digest('hex');
    const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

    async function authUrl(userId) {
        userFile(userId);
        const nonce = crypto.randomBytes(16).toString('hex');
        const payload = `yt.${userId}.${Date.now() + 10 * 60 * 1000}.${nonce}`;
        const q = new URLSearchParams({
            client_id: (await getApp()).id, redirect_uri: redirectUri, response_type: 'code', scope: SCOPES.join(' '),
            access_type: 'offline', prompt: 'select_account consent', state: `${payload}.${mac(payload)}`
        });
        return { url: 'https://accounts.google.com/o/oauth2/v2/auth?' + q, nonce };
    }
    const isState = state => String(state || '').startsWith('yt.');
    function userFromState(state, nonce) {
        const [tag, userId, exp, n, sig] = String(state || '').split('.');
        if (tag !== 'yt' || !sig || !same(sig, mac(`yt.${userId}.${exp}.${n}`)) || Number(exp) < Date.now() || !nonce || !same(n, String(nonce))) return null;
        return userId;
    }

    async function token(params) {
        const a = await getApp();
        const res = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({ client_id: a.id, client_secret: a.secret, ...params }) });
        const data = await res.json();
        if (!data.access_token) {
            throw new YouTubeError(data.error === 'invalid_grant' ? 'انتهى ربط قناة يوتيوب، اربطها من جديد.' : 'تعذر الاتصال بحساب Google الآن.');
        }
        return data;
    }

    async function failure(res) {
        const err = (await res.json().catch(() => null))?.error;
        const reason = err?.errors?.[0]?.reason || err?.details?.find(d => d.reason)?.reason || '';
        const known = {
            accessNotConfigured: 'خدمة YouTube Data API v3 غير مفعّلة في Google Cloud.',
            SERVICE_DISABLED: 'خدمة YouTube Data API v3 غير مفعّلة في Google Cloud.',
            quotaExceeded: 'وصلت لحد الرفع اليومي من يوتيوب، حاول غدًا.',
            uploadLimitExceeded: 'القناة وصلت لحد رفع الفيديوهات، حاول لاحقًا.',
            youtubeSignupRequired: 'حساب Google هذا ليس له قناة يوتيوب.'
        };
        return new YouTubeError(known[reason] || `رفض يوتيوب الطلب: ${err?.message || res.status}`);
    }

    async function channel(accessToken) {
        const res = await fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', { headers: { Authorization: 'Bearer ' + accessToken } });
        if (!res.ok) throw await failure(res);
        const c = (await res.json()).items?.[0];
        if (!c) throw new YouTubeError('حساب Google هذا ليس له قناة يوتيوب.');
        return { id: c.id, title: c.snippet.title.trim(), handle: c.snippet.customUrl || '' };
    }

    async function link(userId, code) {
        const t = await token({ code, grant_type: 'authorization_code', redirect_uri: redirectUri });
        const granted = String(t.scope || '').split(' ');
        if (!t.refresh_token || !SCOPES.every(s => granted.includes(s))) throw new YouTubeError('لم تُمنح كل صلاحيات يوتيوب، أعد الربط ووافق عليها كلها.');
        const c = await channel(t.access_token);
        await write(userId, [...(await read(userId)).filter(x => x.id !== c.id), { ...c, refresh_token: t.refresh_token, linkedAt: new Date().toISOString() }]);
        return c;
    }

    async function status(userId) {
        const channels = await read(userId);
        return { channels: await Promise.all(channels.map(async ({ id, title, handle, refresh_token }) => {
            try {
                await token({ refresh_token, grant_type: 'refresh_token' });
                return { id, title, handle };
            } catch (e) {
                return { id, title, handle, error: e instanceof YouTubeError ? e.message : 'تعذر فحص الربط الآن.' };
            }
        })) };
    }

    // بدون إلغاء الصلاحية عند Google: الإلغاء هناك يفصل باقي القنوات وGoogle Drive لنفس الحساب
    async function unlink(userId, channelId) {
        await write(userId, (await read(userId)).filter(c => c.id !== channelId));
    }

    // القناة المختارة، ولو لم تُحدد والمربوط قناة واحدة فهي المقصودة. ترجع null لو غير واضحة
    const pick = (channels, channelId) => channelId ? channels.find(c => c.id === channelId) || null : (channels.length === 1 ? channels[0] : null);
    async function channelError(userId, channelId) {
        const channels = await read(userId);
        if (!channels.length) return 'اربط قناة يوتيوب أولاً.';
        return pick(channels, channelId) ? null : 'اختر قناة يوتيوب من القنوات المربوطة.';
    }

    // الفيديو يمر من مكان تخزينه إلى يوتيوب مباشرة بدون تحميله في الذاكرة
    async function publish(post, deadline) {
        if (!verifyYouTubePost(post, secret)) throw new YouTubeError('المنشور غير معتمد من صاحب المنصة. عدّله واحفظه من الموقع.');
        const invalid = validateYouTubePost(post);
        if (invalid) throw new YouTubeError(invalid);
        const saved = pick(await read(post.userId), post.youtube?.channelId);
        if (!saved) throw new YouTubeError('قناة يوتيوب المختارة لم تعد مربوطة. اربطها أو اختر قناة أخرى.');
        const { access_token } = await token({ refresh_token: saved.refresh_token, grant_type: 'refresh_token' });
        const { title, description, privacy, tags, category } = videoDetails(post);
        const signal = AbortSignal.timeout(Math.max(1000, deadline - Date.now()));

        const source = await fetch(post.mediaUrl, { signal });
        const size = Number(source.headers.get('content-length'));
        const type = source.headers.get('content-type') || '';
        if (!source.ok || !source.body || !size || type.startsWith('text/')) throw new YouTubeError('تعذر قراءة ملف الفيديو من مكان تخزينه.');

        const start = await fetch('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
            method: 'POST', signal,
            headers: { Authorization: 'Bearer ' + access_token, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': post.mediaType, 'X-Upload-Content-Length': String(size) },
            body: JSON.stringify({ snippet: { title, description, tags, categoryId: category }, status: { privacyStatus: privacy, selfDeclaredMadeForKids: false } })
        });
        const session = start.headers.get('location');
        if (!start.ok || !session) throw await failure(start);

        let done;
        try {
            done = await fetch(session, { method: 'PUT', signal, duplex: 'half', headers: { 'Content-Type': post.mediaType, 'Content-Length': String(size) }, body: source.body });
        } catch (e) {
            // انقطع الاتصال: نسأل يوتيوب هل اكتمل الفيديو قبل ما نعتبره فشل
            done = await fetch(session, { method: 'PUT', headers: { 'Content-Range': `bytes */${size}` }, redirect: 'manual', signal: AbortSignal.timeout(15000) }).catch(() => null);
            if (!done || done.status === 308) throw new YouTubeError('الفيديو كبير ولم يكتمل رفعه في الوقت المتاح (حوالي 4 دقائق).');
        }
        if (!done.ok) throw await failure(done);
        const video = await done.json();
        if (!video.id) throw new YouTubeError('لم يؤكد يوتيوب استلام الفيديو. راجع القناة.');
        return { success: true, channel: saved.title, id: video.id, url: 'https://www.youtube.com/watch?v=' + video.id, privacy: video.status?.privacyStatus || privacy };
    }

    return { authUrl, isState, userFromState, link, unlink, status, channelError, publish };
}

module.exports = { createYouTube, YouTubeError, wantsYouTube, cleanOptions, videoDetails, validateYouTubePost, signYouTubePost, verifyYouTubePost };
