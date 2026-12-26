// النشر المحلي على X ولينكدإن من جهاز صاحب الموقع.
// قواعد الأمان: منشور موقّع من السيرفر فقط، لا تجاوز لأي تحقق، ولا إعادة نشر إلا بعد التأكد أن المنشور لم ينزل.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { promisify } = require('util');
const { idFromUrl } = require('./drive_storage');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');
const auth = require('./local_social_auth');
const { adapters } = require('./local_social_adapters');

const HOUR = 3600 * 1000;
const EXPIRE_MS = 36 * HOUR;
const RETRY_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 3;
const MAX_MEDIA_BYTES = 5 * 1024 * 1024 * 1024; // حد لينكدإن
const FINAL = ['published', 'failed', 'expired', 'needs_review'];

const CONFIG_FILE = path.join(__dirname, 'social_config.json');
const STATE_FILE = path.join(__dirname, 'local_social_state.json');
const DEBUG_DIR = path.join(__dirname, 'scratch', 'social_debug');
const CHROME = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(os.homedir(), 'AppData', 'Local', 'Google', 'Chrome', 'Application', 'chrome.exe')
].find(p => fs.existsSync(p));

const profileDir = platform => path.join(os.homedir(), '.socialflow_profiles', platform);
const esc = s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function readJson(file, fallback) {
    if (!fs.existsSync(file)) return fallback;
    return JSON.parse(fs.readFileSync(file, 'utf8')); // ملف تالف = توقف، حتى لا يضيع سجل منع التكرار
}
function writeJson(file, data) {
    fs.writeFileSync(file + '.tmp', JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(file + '.tmp', file);
}
const loadConfig = () => readJson(CONFIG_FILE, {});
const saveConfig = cfg => writeJson(CONFIG_FILE, cfg);

async function withPage(platform, fn) {
    if (!CHROME) throw new Error('لم يتم العثور على Chrome.');
    const mod = await import('puppeteer-core');
    const browser = await (mod.default || mod).launch({
        executablePath: CHROME,
        userDataDir: profileDir(platform),
        headless: false,
        pipe: true,
        defaultViewport: null,
        args: ['--disable-notifications', '--window-size=1280,900']
    });
    try {
        const page = (await browser.pages())[0] || await browser.newPage();
        page.on('dialog', d => d.accept().catch(() => {}));
        try {
            return await fn(page);
        } catch (e) {
            fs.mkdirSync(DEBUG_DIR, { recursive: true });
            await page.screenshot({ path: path.join(DEBUG_DIR, `${platform}_last_error.png`) }).catch(() => {});
            throw e;
        }
    } finally {
        await browser.close().catch(() => {});
    }
}

// نافذة Chrome عادية بنفس الملف الشخصي، يستخدمها صاحب الحساب للدخول أو حل التحقق
function openForUser(platform, url) {
    fs.mkdirSync(profileDir(platform), { recursive: true });
    return new Promise((resolve, reject) => {
        const p = spawn(CHROME, [`--user-data-dir=${profileDir(platform)}`, '--no-first-run', '--no-default-browser-check', '--disable-background-mode', '--new-window', url], { stdio: 'ignore' });
        p.on('error', reject);
        p.on('exit', () => setTimeout(resolve, 2000));
    });
}

async function downloadMedia(url) {
    const u = new URL(url);
    const fromDrive = Boolean(idFromUrl(url));
    if (!fromDrive && (u.protocol !== 'https:' || u.hostname !== 'res.cloudinary.com')) throw Object.assign(new Error('رابط الوسائط ليس من تخزين المنصة.'), { fatal: true });
    const res = await fetch(u, { signal: AbortSignal.timeout(25 * 60 * 1000), redirect: 'error' });
    if (!res.ok) throw new Error('تعذر تحميل الوسائط: ' + res.status);
    if (fromDrive && !/^video\//.test(res.headers.get('content-type') || '')) throw new Error('Google Drive لم يرسل ملف الفيديو.');
    if (Number(res.headers.get('content-length')) > MAX_MEDIA_BYTES) throw Object.assign(new Error('ملف الوسائط أكبر من 5 جيجا.'), { fatal: true });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'socialflow-'));
    const ext = fromDrive ? (/quicktime/.test(res.headers.get('content-type')) ? '.mov' : '.mp4') : (path.extname(u.pathname).match(/^\.\w{2,5}$/) || ['.jpg'])[0];
    const file = path.join(dir, 'media' + ext);
    await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(file));
    return { file, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

const execFileAsync = promisify(execFile);
const X_SECONDS = 140;
const X_BYTES = 512 * 1024 * 1024;

// X بدون اشتراك يقبل 140 ثانية فقط: نسخة مقصوصة له وحده، بدون إعادة ضغط
async function fitForPlatform(platform, file) {
    if (platform !== 'twitter' || !/\.(mp4|mov)$/i.test(file)) return file;
    const { stdout } = await execFileAsync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]);
    if (Number(stdout) <= X_SECONDS) return file;
    const cut = path.join(path.dirname(file), 'x.mp4');
    await execFileAsync('ffmpeg', ['-v', 'error', '-y', '-i', file, '-t', String(X_SECONDS - 1), '-map', '0:v:0', '-map', '0:a:0?', '-c', 'copy', '-movflags', '+faststart', cut]);
    if (fs.statSync(cut).size > X_BYTES) throw Object.assign(new Error('نسخة X أكبر من 512 ميجا.'), { fatal: true });
    return cut;
}

function createWorker({
    supabase, secret, notify,
    list = adapters, run = withPage, openWindow = openForUser, download = downloadMedia, fit = fitForPlatform,
    getConfig = loadConfig, setConfig = saveConfig, stateFile = STATE_FILE, now = () => new Date(), log = console.log
}) {
    let busy = false;
    let started = false;
    const helperOpen = {};
    const load = () => ({ posts: {}, platforms: {}, ...readJson(stateFile, {}) });
    const update = fn => { const s = load(); fn(s); writeJson(stateFile, s); };
    const entryOf = key => load().posts[key] || {};
    const setEntry = (key, patch) => update(s => { s.posts[key] = { ...s.posts[key], ...patch, at: now().toISOString() }; });

    async function dueRows() {
        const since = new Date(now().getTime() - 7 * 24 * HOUR).toISOString();
        const { data, error } = await supabase.from('scheduled_posts')
            .select('id, status, content, media_urls, platforms, publish_time, post_results')
            .eq('status', 'PUBLISHED').gte('publish_time', since).order('publish_time', { ascending: true });
        if (error) throw new Error(error.message);
        return data.filter(r => auth.localPlatformsOf(r.platforms).length > 0).map(r => ({
            ...(r.post_results || {}),
            id: String(r.id), content: r.content || '', platforms: r.platforms,
            mediaUrl: (r.media_urls || [])[0] || null, dueAt: new Date(r.publish_time).getTime()
        }));
    }

    // الموقع يعيد حفظ كل المنشورات أحيانًا بنسخة أقدم، فنعيد كتابة النتيجة لو اختلفت عن السجل المحلي
    async function report(post) {
        const { posts } = load();
        const mine = {};
        for (const p of auth.localPlatformsOf(post.platforms)) {
            const e = posts[`${post.id}:${p}`];
            if (e && FINAL.includes(e.status)) mine[p] = { status: e.status, url: e.url || null, error: e.error || null, at: e.at };
        }
        const shown = post.localResults || {};
        if (Object.keys(mine).every(p => shown[p]?.at === mine[p].at)) return;
        const { data } = await supabase.from('scheduled_posts').select('post_results').eq('id', post.id).maybeSingle();
        if (!data) return;
        await supabase.from('scheduled_posts').update({ post_results: { ...data.post_results, localResults: { ...shown, ...mine } } }).eq('id', post.id);
    }

    const title = post => esc(String(post.content || 'منشور وسائط').replace(/\s+/g, ' ').slice(0, 70));

    async function finish(platform, post, status, extra = {}) {
        setEntry(`${post.id}:${platform}`, { status, ...extra });
        const label = list[platform].label;
        const head = {
            published: `✅ <b>تم النشر على ${label}</b>`,
            failed: `❌ <b>لم يُنشر على ${label}</b>`,
            expired: `⌛ <b>فات موعد منشور ${label}</b>\nالجهاز كان مغلقًا أو الحساب متوقفًا أكثر من 36 ساعة، فلم يُنشر.`,
            needs_review: `⚠️ <b>راجع منشور ${label} بنفسك</b>\nلم أستطع التأكد أنه نزل، ولن أعيد نشره حتى لا يتكرر.`
        }[status];
        log(`[Local Social] ${platform} ${post.id}: ${status} ${extra.error || extra.url || ''}`);
        await notify(`${head}\n📝 ${title(post)}${extra.url ? `\n🔗 ${esc(extra.url)}` : ''}${extra.error ? `\nالسبب: ${esc(extra.error)}` : ''}`);
    }

    async function pause(platform, err) {
        update(s => { s.platforms[platform] = { paused: true, reason: err.message, url: err.url || list[platform].loginUrl, at: now().toISOString() }; });
        log(`[Local Social] ${platform} متوقف: ${err.message}`);
        await notify(`🔐 <b>${list[platform].label} يحتاجك</b>\n${esc(err.message)}\n\n1️⃣ فتحت لك نافذة Chrome على الجهاز: حل المطلوب بنفسك.\n2️⃣ اقفل النافذة، وسأتأكد من الحساب وأكمل المنشورات المنتظرة تلقائيًا.\n\nلو كنت بعيدًا عن الجهاز، لن يضيع المنشور قبل 36 ساعة. ولو قفلت النافذة قبل الحل، أرسل: <b>تم الحل</b>`);
        help(platform);
    }

    function help(platform) {
        if (helperOpen[platform]) return;
        const url = load().platforms[platform]?.url || list[platform].loginUrl;
        helperOpen[platform] = true;
        Promise.resolve(openWindow(platform, url))
            .catch(e => log('[Local Social] تعذر فتح نافذة الحل: ' + e.message))
            .then(() => { helperOpen[platform] = false; return resume(platform, false); })
            .catch(e => log('[Local Social] ' + e.message));
    }

    // reopen: يفتح النافذة مرة ثانية لو الحساب ما زال متوقفًا
    async function resume(platform, reopen) {
        while (busy) await new Promise(r => setTimeout(r, 1000));
        if (!load().platforms[platform]?.paused || helperOpen[platform]) return;
        busy = true;
        let ok = false, problem = '';
        try {
            await run(platform, page => list[platform].session(page, getConfig()[platform] || {}));
            ok = true;
        } catch (e) {
            problem = e.message;
        } finally {
            busy = false;
        }
        if (ok) {
            update(s => { delete s.platforms[platform]; });
            await notify(`🟢 <b>${list[platform].label} رجع يعمل</b>\nسأكمل المنشورات المنتظرة الآن.`);
            await tick();
        } else {
            await notify(`🟠 <b>${list[platform].label} ما زال متوقفًا</b>\n${esc(problem)}\n${reopen ? 'فتحت النافذة على الجهاز مرة ثانية.' : 'أرسل <b>تم الحل</b> لأفتح النافذة وأفحص من جديد.'}`);
            if (reopen) help(platform);
        }
    }

    // طلبات «ربط الحساب» و«إيقاف» القادمة من الموقع، وحالة الحسابات التي يعرضها
    const profile = () => supabase.from('user_profiles').select('id, auto_reply_config').eq('email', auth.OWNER_EMAIL).maybeSingle();
    let lastSeen = 0;
    async function syncSite() {
        // الجهاز أُغلق أثناء الربط
        for (const p of Object.keys(list)) {
            if (load().accounts?.[p]?.status === 'connecting' && !helperOpen[p]) setAccount(p, 'error', { error: 'توقف البوت أثناء الربط، اضغط «ربط الحساب» مرة ثانية' });
        }
        const { data: row } = await profile();
        if (!row) return;
        const requests = row.auto_reply_config?.local_social?.requests || {};
        for (const platform of Object.keys(list)) {
            const req = requests[platform];
            if (!req?.at || load().handled?.[platform] === req.at || helperOpen[platform]) continue;
            update(s => { s.handled = { ...s.handled, [platform]: req.at }; });
            if (req.action === 'off') {
                const config = getConfig();
                setConfig({ ...config, [platform]: { ...config[platform], enabled: false } });
                setAccount(platform, 'off');
            } else if (req.action === 'connect') {
                connect(platform, req);
            }
        }
        await reportAccounts(row);
    }

    const setAccount = (platform, status, extra = {}) => update(s => { s.accounts = { ...s.accounts, [platform]: { status, ...extra } }; });

    async function reportAccounts(row) {
        const state = load();
        const accounts = {};
        for (const p of Object.keys(list)) {
            accounts[p] = state.platforms[p]?.paused ? { status: 'blocked', error: state.platforms[p].reason } : state.accounts?.[p] || { status: 'off' };
        }
        const shown = row.auto_reply_config?.local_social?.accounts;
        if (JSON.stringify(shown) === JSON.stringify(accounts) && now().getTime() - lastSeen < 5 * 60 * 1000) return;
        const { data: fresh } = await profile();
        if (!fresh) return;
        const cfg = fresh.auto_reply_config || {};
        await supabase.from('user_profiles').update({
            auto_reply_config: { ...cfg, local_social: { ...cfg.local_social, accounts, seenAt: now().toISOString() } }
        }).eq('id', fresh.id);
        lastSeen = now().getTime();
    }

    // دخول يدوي مرة واحدة في Chrome، ثم تجهيز منشور تجريبي بدون نشره، ثم التفعيل. الجلسة تبقى محفوظة على الجهاز
    async function connect(platform, req) {
        const label = list[platform].label;
        const cfg = { ...getConfig()[platform], enabled: false };
        if (req.companyUrl) Object.assign(cfg, { companyUrl: req.companyUrl, pageName: req.pageName });
        delete cfg.handle;
        helperOpen[platform] = true;
        setAccount(platform, 'connecting');
        try {
            const check = async () => {
                while (busy) await new Promise(r => setTimeout(r, 1000));
                busy = true;
                try {
                    await run(platform, async page => {
                        const { identity } = await list[platform].session(page, {});
                        if (identity) cfg.handle = identity;
                        await list[platform].compose(page, cfg, { text: 'تجربة داخلية بدون نشر\nسطر ثان #تجربة', mediaPath: path.join(__dirname, 'logo.png') });
                    });
                } finally {
                    busy = false;
                }
            };
            try {
                await check(); // الجلسة المحفوظة تكفي لو ما زالت سليمة
            } catch (e) {
                if (!e.blocked) throw e;
                await notify(`🔑 <b>ربط ${label}</b>\nفتحت نافذة Chrome على الجهاز: سجّل دخولك، ثم اقفل النافذة وسأكمل وحدي.`);
                await openWindow(platform, list[platform].loginUrl);
                await check();
            }
            const before = getConfig()[platform] || {};
            setConfig({ ...getConfig(), [platform]: { ...cfg, enabled: true, enabledAt: (before.enabled && before.enabledAt) || now().toISOString() } });
            update(s => { delete s.platforms[platform]; });
            setAccount(platform, 'connected', { name: cfg.handle ? '@' + cfg.handle : cfg.pageName });
            await notify(`✅ <b>تم ربط ${label}</b>\nالجلسة محفوظة، والمنشورات المجدولة ستنزل تلقائيًا.`);
        } catch (e) {
            log(`[Local Social] فشل ربط ${platform}: ${e.message}`);
            setAccount(platform, 'error', { error: e.message });
            await notify(`❌ <b>لم يكتمل ربط ${label}</b>\n${esc(e.message)}\nاضغط «ربط الحساب» في الموقع للمحاولة مرة ثانية.`);
        } finally {
            helperOpen[platform] = false;
        }
    }

    async function publish(platform, post, cfg) {
        const adapter = list[platform];
        const key = `${post.id}:${platform}`;
        const text = auth.captionFor(post, platform);
        let media = null;
        try {
            const result = await run(platform, async page => {
                await adapter.session(page, cfg);
                const before = entryOf(key);
                if (before.status === 'submitting') {
                    // ضغطنا «نشر» قبل كده ولم نعرف النتيجة
                    const seen = await adapter.find(page, cfg, { text, since: Date.parse(before.submittedAt) });
                    if (seen.state === 'found') return { status: 'published', url: seen.url };
                    if (seen.state !== 'absent' || before.resubmitted) return { status: 'needs_review' };
                    setEntry(key, { status: 'retry', resubmitted: true });
                }
                if (post.mediaUrl) media = await download(post.mediaUrl);
                await adapter.compose(page, cfg, { text, mediaPath: media && await fit(platform, media.file) });
                // يُسجل قبل الضغط: لو انقطع الجهاز هنا، لا نعيد النشر قبل التأكد
                setEntry(key, { status: 'submitting', submittedAt: now().toISOString() });
                const sent = await adapter.submit(page, cfg);
                if (sent) return { status: 'published', url: sent.url };
                const seen = await adapter.find(page, cfg, { text, since: Date.parse(entryOf(key).submittedAt) });
                return seen.state === 'found' ? { status: 'published', url: seen.url } : { status: 'needs_review' };
            });
            await finish(platform, post, result.status, result.url ? { url: result.url } : {});
        } catch (e) {
            if (e.blocked) return pause(platform, e);
            const entry = entryOf(key);
            if (e.fatal && (entry.status !== 'submitting' || e.notPosted)) return finish(platform, post, 'failed', { error: e.message });
            const attempts = (entry.attempts || 0) + 1;
            log(`[Local Social] ${platform} محاولة ${attempts}: ${e.message}`);
            if (attempts >= MAX_ATTEMPTS) {
                return finish(platform, post, entry.status === 'submitting' ? 'needs_review' : 'failed', { error: e.message, attempts });
            }
            // حالة submitting تبقى كما هي، فتبدأ المحاولة التالية بالتأكد أولًا
            setEntry(key, { status: entry.status || 'retry', attempts, retryAt: now().getTime() + RETRY_MS });
        } finally {
            if (media) media.cleanup();
        }
    }

    async function tick() {
        if (busy) return;
        busy = true;
        try {
            await syncSite().catch(e => log('[Local Social] تعذرت مزامنة الموقع: ' + e.message));
            const config = getConfig();
            const enabled = Object.keys(list).filter(p => config[p]?.enabled && !helperOpen[p]);
            if (enabled.length === 0) return;
            if (!started) {
                started = true;
                for (const p of enabled) if (load().platforms[p]?.paused) setTimeout(() => resume(p, true).catch(e => log(e.message)), 0);
            }
            const posts = await dueRows();
            const time = now();
            for (const platform of enabled) {
                for (const post of posts) {
                    if (load().platforms[platform]?.paused) break;
                    if (!auth.localPlatformsOf(post.platforms).includes(platform)) continue;
                    const key = `${post.id}:${platform}`;
                    const entry = entryOf(key);
                    if (FINAL.includes(entry.status)) continue;
                    // منشورات أقدم من تفعيل المنصة لا تخصنا
                    if (post.dueAt < Date.parse(config[platform].enabledAt || 0)) continue;
                    if (!auth.verifyLocalPost(post, secret)) {
                        await finish(platform, post, 'failed', { error: 'توقيع المنشور غير صحيح، فلم يُعتمد للنشر.' });
                        continue;
                    }
                    if (entry.status !== 'submitting' && time.getTime() - post.dueAt > EXPIRE_MS) {
                        await finish(platform, post, 'expired');
                        continue;
                    }
                    if (entry.retryAt && time.getTime() < entry.retryAt) continue;
                    await publish(platform, post, config[platform]);
                }
            }
            for (const post of posts) await report(post);
        } catch (e) {
            log('[Local Social] ' + e.message);
        } finally {
            busy = false;
        }
    }

    return {
        tick,
        async solved() {
            const paused = Object.keys(load().platforms).filter(p => load().platforms[p].paused);
            if (paused.length === 0) return notify('🟢 X ولينكدإن لا ينتظران أي تحقق.');
            for (const p of paused) {
                if (helperOpen[p]) await notify(`اقفل نافذة Chrome الخاصة بـ ${list[p].label} على الجهاز، وسأكمل تلقائيًا.`);
                else await resume(p, true);
            }
        }
    };
}

module.exports = { createWorker, withPage, downloadMedia, fitForPlatform };
