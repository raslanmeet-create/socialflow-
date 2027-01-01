// تخزين مؤقت للفيديوهات الكبيرة في Google Drive الخاص بكل مستخدم.
// الصلاحية drive.file: المنصة ترى الملفات التي رفعتها هي فقط. الربط محفوظ مشفرًا في Supabase، ولا يصل للمتصفح.
const crypto = require('crypto');

const BUCKET = 'bot_sessions';
const APP_FILE = 'drive_links/app.json';
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const TAG = 'socialflow'; // appProperties على كل ملف نرفعه
const AFTER_SUCCESS_MS = 60 * 60 * 1000;
const UNUSED_MS = 24 * 60 * 60 * 1000; // ملف رُفع ولم يُحفظ له منشور
const LOCAL = ['twitter', 'linkedin'];
const ID_RE = /^[\w-]{20,80}$/;
const USER_RE = /^[0-9a-f-]{36}$/i;

const publicUrl = id => `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`;
const idFromUrl = url => (String(url || '').match(/^https:\/\/drive\.usercontent\.google\.com\/download\?id=([\w-]{20,80})&export=download&confirm=t$/) || [])[1] || null;

class DriveError extends Error {}

// هل ما زال المنشور يحتاج ملفه؟ يُحذف فقط بعد ساعة من نجاح كل المنصات المختارة
function stillNeedsFile(post, now = Date.now()) {
    if (post.status !== 'PUBLISHED') return true;
    let last = Date.parse(post.publishedAt);
    for (const p of post.platforms || []) {
        if (LOCAL.includes(p)) {
            const r = post.localResults?.[p];
            if (r?.status !== 'published') return true;
            last = Math.max(last, Date.parse(r.at));
        } else {
            const r = post.publishResults?.[p];
            if (!r?.success || r.feed?.success === false || r.story?.success === false) return true;
        }
    }
    return !(now - last >= AFTER_SUCCESS_MS); // وقت غير معروف = يبقى
}

function createDrive({ supabase, secret, redirectUri }) {
    const key = crypto.createHash('sha256').update('socialflow-drive:' + secret).digest();
    const files = () => supabase.storage.from(BUCKET);
    const userFile = userId => {
        if (!USER_RE.test(String(userId || ''))) throw new DriveError('حساب غير صالح.');
        return `drive_links/${userId}.json`;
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
    async function read(name) {
        const { data, error } = await files().download(name);
        return error || !data ? null : open(await data.text());
    }
    async function write(name, data) {
        const { error } = await files().upload(name, Buffer.from(seal(data)), { upsert: true, contentType: 'application/json', cacheControl: '0' });
        if (error) throw new Error(error.message);
    }

    // بيانات تطبيق Google: من البيئة، وإلا المحفوظة مشفرة في Supabase
    let appCache = null;
    async function app() {
        if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) return { id: process.env.GOOGLE_CLIENT_ID, secret: process.env.GOOGLE_CLIENT_SECRET };
        appCache = appCache || await read(APP_FILE);
        if (!appCache) throw new DriveError('ربط Google Drive غير مجهز على السيرفر.');
        return appCache;
    }

    const mac = text => crypto.createHmac('sha256', key).update(text).digest('hex');
    const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

    async function authUrl(userId) {
        userFile(userId);
        const nonce = crypto.randomBytes(16).toString('hex');
        const payload = `${userId}.${Date.now() + 10 * 60 * 1000}.${nonce}`;
        const q = new URLSearchParams({
            client_id: (await app()).id, redirect_uri: redirectUri, response_type: 'code', scope: SCOPE,
            access_type: 'offline', prompt: 'select_account consent', state: `${payload}.${mac(payload)}`
        });
        return { url: 'https://accounts.google.com/o/oauth2/v2/auth?' + q, nonce };
    }

    // nonce محفوظ في كوكي المتصفح الذي بدأ الربط، فلا يمكن ربط Drive شخص بحساب شخص آخر
    function userFromState(state, nonce) {
        const [userId, exp, n, sig] = String(state || '').split('.');
        const payload = `${userId}.${exp}.${n}`;
        if (!sig || !same(sig, mac(payload)) || Number(exp) < Date.now() || !nonce || !same(n, String(nonce))) return null;
        return userId;
    }

    async function token(params) {
        const a = await app();
        const res = await fetch('https://oauth2.googleapis.com/token', {
            method: 'POST', body: new URLSearchParams({ client_id: a.id, client_secret: a.secret, ...params })
        });
        const data = await res.json();
        if (!data.access_token) throw Object.assign(new DriveError('انتهى ربط Google Drive، اربطه من جديد من الإعدادات.'), { code: data.error });
        return data;
    }

    // المفتاح المؤقت مرتبط بالربط نفسه وليس بالمستخدم، فتغيير الحساب يسري فورًا على كل السيرفرات
    const tokens = new Map();
    async function accessFor(refreshToken) {
        const hit = tokens.get(refreshToken);
        if (hit && hit.until > Date.now()) return hit.token;
        const t = await token({ refresh_token: refreshToken, grant_type: 'refresh_token' });
        tokens.set(refreshToken, { token: t.access_token, until: Date.now() + (t.expires_in - 300) * 1000 });
        return t.access_token;
    }

    async function call(accessToken, path, init = {}) {
        const res = await fetch('https://www.googleapis.com' + path, { ...init, headers: { Authorization: 'Bearer ' + accessToken, ...init.headers } });
        if (!res.ok) {
            const body = await res.json().catch(() => null);
            throw Object.assign(new Error('Google Drive: ' + (body?.error?.message || res.status)), { status: res.status });
        }
        return res;
    }

    // الحساب السابق يبقى في old حتى تُحذف فيديوهاته المتبقية، ولا يُرفع إليه شيء جديد
    async function link(userId, code) {
        const t = await token({ code, grant_type: 'authorization_code', redirect_uri: redirectUri });
        if (!t.refresh_token || !String(t.scope || '').split(' ').includes(SCOPE)) throw new DriveError('لم تُمنح صلاحية Google Drive، أعد الربط ووافق عليها.');
        const { user } = await (await call(t.access_token, '/drive/v3/about?fields=user(emailAddress)')).json();
        const before = await read(userFile(userId));
        const old = [...(before?.old || []), ...(before ? [{ refresh_token: before.refresh_token, email: before.email }] : [])]
            .filter(o => o.email !== user.emailAddress);
        await write(userFile(userId), { refresh_token: t.refresh_token, email: user.emailAddress, linkedAt: new Date().toISOString(), old });
    }

    async function access(userId) {
        const saved = await read(userFile(userId));
        return saved ? accessFor(saved.refresh_token) : null;
    }

    async function api(userId, path, init) {
        const t = await access(userId);
        if (!t) throw new DriveError('اربط Google Drive من الإعدادات أولاً.');
        return call(t, path, init);
    }
    const json = body => ({ method: 'POST', headers: { 'Content-Type': 'application/json; charset=UTF-8' }, body: JSON.stringify(body) });

    async function status(userId) {
        try {
            if (!await access(userId)) return { linked: false };
            const { user, storageQuota: q } = await (await api(userId, '/drive/v3/about?fields=user(emailAddress),storageQuota')).json();
            return { linked: true, email: user.emailAddress, free: q.limit ? Number(q.limit) - Number(q.usage) : null };
        } catch (e) {
            return { linked: false, error: e instanceof DriveError ? e.message : 'تعذر الوصول إلى Google Drive الآن.' };
        }
    }

    async function unlink(userId, { revoke = true } = {}) {
        const saved = await read(userFile(userId));
        for (const l of saved && revoke ? [saved, ...(saved.old || [])] : []) {
            await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', body: new URLSearchParams({ token: l.refresh_token }) }).catch(() => {});
        }
        const { error } = await files().remove([userFile(userId)]);
        if (error) throw new Error(error.message);
    }

    async function folder(userId) {
        const q = encodeURIComponent(`mimeType='application/vnd.google-apps.folder' and trashed=false and appProperties has { key='${TAG}' and value='folder' }`);
        const { files: found } = await (await api(userId, `/drive/v3/files?q=${q}&fields=files(id)&pageSize=1`)).json();
        if (found[0]) return found[0].id;
        const made = await api(userId, '/drive/v3/files?fields=id', json({ name: 'SocialFlow - فيديوهات مجدولة', mimeType: 'application/vnd.google-apps.folder', appProperties: { [TAG]: 'folder' } }));
        return (await made.json()).id;
    }

    // جلسة رفع يكملها المتصفح مباشرة مع Google على أجزاء
    async function uploadSession(userId, { name, type, size, origin }) {
        const res = await api(userId, '/upload/drive/v3/files?uploadType=resumable&fields=id', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': type, 'X-Upload-Content-Length': String(size), Origin: origin },
            body: JSON.stringify({ name, parents: [await folder(userId)], appProperties: { [TAG]: 'media' } })
        });
        return res.headers.get('location');
    }

    // يتأكد أن الملف من رفع المنصة في حساب هذا المستخدم، ويفتحه بالرابط ليسحبه فيسبوك وإنستجرام
    async function publish(userId, id) {
        if (!ID_RE.test(String(id))) throw new DriveError('ملف الفيديو غير صالح، ارفعه من جديد.');
        const saved = await read(userFile(userId));
        if (!saved) throw new DriveError('اربط Google Drive من الإعدادات أولاً.');
        let f = null, t = null;
        // الملف قد يكون في الحساب السابق لو تغيّر الحساب والمنشور ما زال منتظرًا
        for (const l of [saved, ...(saved.old || [])]) {
            try {
                t = await accessFor(l.refresh_token);
                f = await (await call(t, `/drive/v3/files/${id}?fields=id,mimeType,appProperties,trashed`)).json();
                break;
            } catch (e) {
                if (e.status !== 404 && l === saved) throw e;
            }
        }
        if (f?.appProperties?.[TAG] !== 'media' || f.trashed || !String(f.mimeType).startsWith('video/')) throw new DriveError('ملف الفيديو غير صالح، ارفعه من جديد.');
        await call(t, `/drive/v3/files/${id}/permissions`, json({ role: 'reader', type: 'anyone' }));
        return { url: publicUrl(id), type: f.mimeType };
    }

    // حذف نهائي (بدون المهملات). posts = كل المنشورات التي ملفاتها على Drive
    async function cleanup(posts, now = Date.now()) {
        const { data: links, error } = await files().list('drive_links', { limit: 1000 });
        if (error) throw new Error(error.message);
        const needed = new Set(), used = new Set();
        for (const p of posts) {
            const keep = stillNeedsFile(p, now);
            for (const id of [p.mediaUrl, p.instagramMediaUrl].map(idFromUrl)) {
                if (!id) continue;
                used.add(id);
                if (keep) needed.add(id);
            }
        }
        let deleted = 0;
        for (const l of links) {
            const userId = l.name.replace(/\.json$/, '');
            if (!USER_RE.test(userId)) continue;
            const saved = await read(userFile(userId));
            const keepOld = [];
            for (const l of saved ? [saved, ...(saved.old || [])] : []) {
                const isOld = l !== saved;
                try {
                    const t = await accessFor(l.refresh_token);
                    const q = encodeURIComponent(`appProperties has { key='${TAG}' and value='media' }`);
                    const { files: list } = await (await call(t, `/drive/v3/files?q=${q}&fields=files(id,createdTime)&pageSize=1000`)).json();
                    let left = list.length;
                    for (const f of list) {
                        if (needed.has(f.id) || (!used.has(f.id) && now - Date.parse(f.createdTime) < UNUSED_MS)) continue;
                        await call(t, '/drive/v3/files/' + f.id, { method: 'DELETE' });
                        deleted++;
                        left--;
                    }
                    if (isOld && left > 0) keepOld.push(l);
                } catch (e) {
                    console.warn('[Drive Cleanup]', e.message);
                    if (isOld && e.code !== 'invalid_grant') keepOld.push(l);
                }
            }
            if (saved?.old?.length && keepOld.length !== saved.old.length) {
                const fresh = await read(userFile(userId));
                if (fresh?.refresh_token === saved.refresh_token) await write(userFile(userId), { ...fresh, old: keepOld });
            }
        }
        return deleted;
    }

    // حذف ملفات منشور حذفه صاحبه من الموقع
    async function remove(userId, ids) {
        const saved = await read(userFile(userId));
        for (const l of saved ? [saved, ...(saved.old || [])] : []) {
            const t = await accessFor(l.refresh_token).catch(() => null);
            if (!t) continue;
            for (const id of ids) await call(t, '/drive/v3/files/' + id, { method: 'DELETE' }).catch(e => { if (e.status !== 404) console.warn('[Drive Remove]', e.message); });
        }
    }

    return { remove, access, authUrl, userFromState, link, unlink, status, uploadSession, publish, cleanup, app, saveApp: a => write(APP_FILE, a), _seal: seal, _open: open };
}

module.exports = { stillNeedsFile, createDrive, DriveError, publicUrl, idFromUrl };
