// node drive_storage_test.js — بدون اتصال بـ Google
const assert = require('assert');
const { createDrive, publicUrl, idFromUrl } = require('./drive_storage');

const store = new Map();
const supabase = { storage: { from: () => ({
    download: async n => store.has(n) ? { data: { text: async () => store.get(n) } } : { error: { message: 'none' } },
    upload: async (n, b) => { store.set(n, b.toString()); return {}; },
    remove: async ([n]) => { store.delete(n); return {}; },
    list: async () => ({ data: [...store.keys()].map(k => ({ name: k.replace('drive_links/', '') })) })
}) } };
const U = '36a81f14-e396-4670-9cc5-3206c55f2596';
const ID = n => 'file_' + String(n).padStart(20, '0');
let account = 'a@x';
const google = { deleted: [], old: [1, 2, 3, 4], fail: false };
global.fetch = async (url, init = {}) => {
    if (url.includes('/about')) return { ok: true, json: async () => ({ user: { emailAddress: account }, storageQuota: { limit: '100', usage: '40' } }) };
    const ok = d => ({ ok: true, status: 200, json: async () => d, headers: new Map() });
    if (url.includes('oauth2.googleapis.com/token')) return ok({ access_token: 'at-' + account, refresh_token: 'rt-secret-' + account, expires_in: 3600, scope: 'https://www.googleapis.com/auth/drive.file' });
    if (init.method === 'DELETE') { google.deleted.push(url.split('/').pop()); return ok({}); }
    if (url.includes('/drive/v3/files?q=')) return ok({ files: (init.headers.Authorization === 'Bearer at-a@x' ? google.old : []).filter(n => !google.deleted.includes(ID(n))).map(n => ({ id: ID(n), createdTime: google.created })) });
    if (/files\/[\w-]+\?fields/.test(url)) return ok({ id: 'x', mimeType: 'video/mp4', appProperties: google.foreign ? {} : { socialflow: 'media' } });
    return ok({});
};
(async () => {
    delete process.env.GOOGLE_CLIENT_ID;
    const d = createDrive({ supabase, secret: 's', redirectUri: 'https://r' });
    await d.saveApp({ id: 'cid', secret: 'csecret' });
    const { url, nonce } = await d.authUrl(U);
    const state = new URL(url).searchParams.get('state');
    assert.equal(d.userFromState(state, nonce), U);
    assert.equal(d.userFromState(state, 'f'.repeat(32)), null);
    assert.equal(d.userFromState(state, undefined), null);
    assert.equal(d.userFromState(state.replace(U, U.replace('3', '4')), nonce), null);
    assert.throws(() => d._open(store.get('drive_links/app.json').replace(/"tag":"./, '"tag":"A').replace('"tag":"A', '"tag":"B')));
    await d.link(U, 'code');
    assert.ok(![...store.values()].join().includes('rt-secret') && ![...store.values()].join().includes('csecret'));
    assert.equal((await d.publish(U, ID(1))).url, publicUrl(ID(1)));
    await assert.rejects(d.publish(U, '../../etc'));
    google.foreign = true; await assert.rejects(d.publish(U, ID(1))); google.foreign = false;
    assert.equal(idFromUrl(publicUrl(ID(1))), ID(1));
    assert.equal(idFromUrl('https://evil.com/download?id=' + ID(1) + '&export=download&confirm=t'), null);
    google.created = new Date(Date.now() - 96 * 3600e3).toISOString();
    const old = new Date(Date.now() - 72 * 3600e3).toISOString(), fresh = new Date(Date.now() - 3600e3).toISOString();
    await d.cleanup([
        { status: 'PUBLISHED', publish_time: old, urls: [publicUrl(ID(1))] },   // نُشر من 3 أيام: يُحذف
        { status: 'PENDING', publish_time: old, urls: [null, publicUrl(ID(2))] }, // منتظر
        { status: 'PUBLISHED', publish_time: fresh, urls: [publicUrl(ID(3))] }   // نُشر الآن
    ]);
    assert.deepEqual(google.deleted, [ID(1), ID(4)]); // 4 حُذف منشوره
    // تغيير الحساب: الجديد يعمل فورًا، والقديم يبقى فقط حتى تُحذف ملفاته
    const saved = () => d._open(store.get(`drive_links/${U}.json`));
    assert.equal((await d.status(U)).email, 'a@x');
    account = 'b@x';
    const other = createDrive({ supabase, secret: 's', redirectUri: 'https://r' }); // سيرفر آخر
    await other.link(U, 'code');
    assert.equal(await d.access(U), 'at-b@x');
    assert.deepEqual([saved().email, saved().old.map(o => o.email)], ['b@x', ['a@x']]);
    await d.cleanup([{ status: 'PENDING', publish_time: old, urls: [publicUrl(ID(2))] }]);
    assert.equal(saved().old.length, 1); // ما زال به فيديو منتظر
    await d.cleanup([]);
    assert.equal(saved().old.length, 0); assert.equal(saved().email, 'b@x');
    await d.unlink(U);
    assert.equal((await d.status(U)).linked, false);
    console.log('✅ drive_storage: كل الاختبارات نجحت');
})().catch(e => { console.error('❌', e); process.exitCode = 1; });
