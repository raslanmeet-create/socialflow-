// node youtube_channel_test.js — بدون اتصال بـ Google
const assert = require('assert');
const yt = require('./youtube_channel');
const store = new Map();
const supabase = { storage: { from: () => ({
    download: async n => store.has(n) ? { data: { text: async () => store.get(n) } } : { error: { message: 'none' } },
    upload: async (n, b) => { store.set(n, b.toString()); return {}; },
    remove: async ([n]) => { store.delete(n); return {}; }
}) } };
const U = '36a81f14-e396-4670-9cc5-3206c55f2596';
const g = { scope: 'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly', sent: null, got: 0, cut: null, calls: [] };
const res = (d, h = {}, status = 200) => ({ ok: status < 300, status, headers: new Headers(h), json: async () => d, body: (async function* () { yield Buffer.alloc(10); })() });
global.fetch = async (url, init = {}) => {
    url = String(url); g.calls.push(url);
    if (url.includes('/token')) return res(g.revoked ? { error: 'invalid_grant' } : { access_token: 'at', refresh_token: 'rt-secret', scope: g.scope });
    if (url.includes('/channels')) return res({ items: [{ id: 'UC1', snippet: { title: 'Raslans' } }] });
    if (url.includes('/upload/youtube')) { g.sent = JSON.parse(init.body); return g.reject || res({}, { location: 'https://session' }); }
    if (url === 'https://session') {
        if (init.headers['Content-Range']) return g.cut === 'done' ? res({ id: 'v2' }) : res({}, {}, 308);
        if (g.cut) throw new Error('cut');
        for await (const c of init.body) g.got += c.length;
        return res({ id: 'v1', status: { privacyStatus: 'public' } });
    }
    return res({}, { 'content-length': '10', 'content-type': 'video/mp4' });
};
(async () => {
    const y = yt.createYouTube({ supabase, secret: 's', redirectUri: 'https://r', getApp: async () => ({ id: 'cid', secret: 'cs' }) });
    const { url, nonce } = await y.authUrl(U);
    const state = new URL(url).searchParams.get('state');
    assert.ok(y.isState(state) && !y.isState(U + '.1.2.3'));
    assert.equal(y.userFromState(state, nonce), U);
    assert.equal(y.userFromState(state, 'f'.repeat(32)), null);
    assert.equal(y.userFromState(state.replace(U, U.replace('3', '4')), nonce), null);
    assert.equal(y.userFromState(state, undefined), null);

    const full = g.scope; g.scope = full.split(' ')[0];
    await assert.rejects(y.link(U, 'c'), /صلاحيات/); g.scope = full;
    await y.link(U, 'c');
    assert.ok(![...store.values()].join().includes('rt-secret'));
    assert.equal((await y.status(U)).channel, 'Raslans');

    const post = { userId: U, platforms: ['youtube'], content: 'أول <سطر>\nباقي الوصف', mediaUrl: 'https://m/v.mp4', mediaType: 'video/mp4' };
    const soon = () => Date.now() + 5000;
    await assert.rejects(y.publish(post, soon()), /غير معتمد/);
    post.youtubeSignature = yt.signYouTubePost(post, 's');
    const r = await y.publish(post, soon());
    assert.deepEqual([r.success, r.id, r.privacy, g.got], [true, 'v1', 'public', 10]);
    assert.equal(g.sent.snippet.title, 'أول سطر');
    await assert.rejects(y.publish({ ...post, content: 'نص اتغير' }, soon()), /غير معتمد/);
    await assert.rejects(y.publish({ ...post, userId: U.replace('3', '4') }, soon()), /غير معتمد/);
    g.cut = 'done'; assert.equal((await y.publish(post, soon())).id, 'v2');
    g.cut = 'half'; await assert.rejects(y.publish(post, soon()), /لم يكتمل/); g.cut = null;
    g.reject = res({ error: { errors: [{ reason: 'quotaExceeded' }] } }, {}, 403); await assert.rejects(y.publish(post, soon()), /اليومي/); g.reject = null;
    g.revoked = true; assert.match((await y.status(U)).error, /من جديد/); g.revoked = false;

    const v = p => yt.validateYouTubePost({ ...post, ...p });
    assert.equal(v({}), null);
    assert.equal(v({ platforms: ['facebook'], mediaUrl: null }), null);
    assert.match(v({ mediaType: 'image/png' }), /الفيديو فقط/);
    assert.match(v({ content: '' }), /عنوان/);
    assert.match(v({ youtube: { title: 'x'.repeat(101) } }), /101/);
    assert.match(v({ content: 'س'.repeat(2600) }), /أطول/);
    await y.unlink(U); assert.deepEqual(await y.status(U), { linked: false });
    console.log('youtube tests ok');
})().catch(e => { console.error(e); process.exit(1); });
