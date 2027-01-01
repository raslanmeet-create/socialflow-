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
    if (url.includes('/channels')) return res({ items: [{ id: 'UC1', snippet: { title: 'Raslans' + (g.channel || '') }, ...(g.channel && { id: g.channel }) }] });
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
    assert.deepEqual((await y.status(U)).channels.map(c => c.title), ['Raslans']);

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
    g.revoked = true; assert.match((await y.status(U)).channels[0].error, /من جديد/); g.revoked = false;

    const v = p => yt.validateYouTubePost({ ...post, ...p });
    assert.equal(v({}), null);
    assert.equal(v({ platforms: ['facebook'], mediaUrl: null }), null);
    assert.match(v({ mediaType: 'image/png' }), /الفيديو فقط/);
    assert.match(v({ content: '' }), /عنوان/);
    assert.match(v({ youtube: { title: 'x'.repeat(101) } }), /101/);
    assert.match(v({ content: 'س'.repeat(2600) }), /أطول/);

    // كذا قناة
    assert.equal(await y.channelError(U, ''), null);
    await y.link(U, 'c'); assert.equal((await y.status(U)).channels.length, 1);
    g.channel = 'UC2'; await y.link(U, 'c'); g.channel = null;
    assert.match(await y.channelError(U, ''), /اختر قناة/); assert.equal(await y.channelError(U, 'UC2'), null); assert.match(await y.channelError(U, 'UC9'), /اختر قناة/);
    const signed = o => { const p = { ...post, youtube: yt.cleanOptions(JSON.stringify(o)) }; p.youtubeSignature = yt.signYouTubePost(p, 's'); return p; };
    const full2 = signed({ channelId: 'UC2', title: 'عنوان', description: 'وصف', hashtags: '#تسويق رسلان، #تسويق', tags: 'تسويق, إدارة مطاعم، seo', category: '27', privacy: 'unlisted' });
    assert.equal((await y.publish(full2, soon())).channel, 'RaslansUC2');
    assert.deepEqual(g.sent, { snippet: { title: 'عنوان', description: 'وصف\n\n#تسويق #رسلان', tags: ['تسويق', 'إدارة مطاعم', 'seo'], categoryId: '27' }, status: { privacyStatus: 'unlisted', selfDeclaredMadeForKids: false } });
    await assert.rejects(y.publish({ ...full2, youtube: { ...full2.youtube, channelId: 'UC1' } }, soon()), /غير معتمد/);
    await assert.rejects(y.publish({ ...full2, youtube: { ...full2.youtube, tags: 'x' } }, soon()), /غير معتمد/);
    await assert.rejects(y.publish(signed({}), soon()), /لم تعد مربوطة/);
    assert.match(v({ youtube: { tags: 'x'.repeat(501) } }), /501/);
    assert.match(v({ youtube: { hashtags: Array.from({ length: 16 }, (_, i) => '#h' + i).join(' ') } }), /16/);
    assert.equal(yt.videoDetails({ ...post, youtube: { category: '999' } }).category, '22');
    assert.deepEqual(yt.cleanOptions('not json').title, '');
    await y.unlink(U, 'UC1'); assert.deepEqual((await y.status(U)).channels.map(c => c.id), ['UC2']);
    await y.unlink(U, 'UC2'); assert.deepEqual(await y.status(U), { channels: [] });
    assert.ok(!g.calls.some(c => c.includes('revoke')));
    console.log('youtube tests ok');
})().catch(e => { console.error(e); process.exit(1); });
