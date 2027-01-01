const { shareToGroups, scanPageGroups, openLoginWindow, isFacebookLoggedIn, sendTelegramAlert, abortCurrentSharing } = require('./fb_auto_worker');
const boosterService = require('./booster_service');
const fs = require('fs');
const path = require('path');
require('dotenv').config();

const logStream = fs.createWriteStream(path.join(__dirname, 'daemon_out.log'), { flags: 'a' });
const errStream = fs.createWriteStream(path.join(__dirname, 'daemon_err.log'), { flags: 'a' });
const origLog = console.log;
console.log = (...args) => {
    try { origLog(...args); } catch (e) {}
    try { logStream.write(`[${new Date().toLocaleTimeString('ar-EG')}] ` + args.map(a => typeof a === 'object' ? JSON.stringify(a) : a).join(' ') + '\n'); } catch (e) {}
};
const origErr = console.error;
console.error = (...args) => {
    try { origErr(...args); } catch (e) {}
    try { errStream.write(`[${new Date().toLocaleTimeString('ar-EG')}] ` + args.map(a => typeof a === 'object' ? JSON.stringify(a) : a).join(' ') + '\n'); } catch (e) {}
};
const origWarn = console.warn;
console.warn = (...args) => {
    try { origWarn(...args); } catch (e) {}
    try { logStream.write(`[${new Date().toLocaleTimeString('ar-EG')}] ` + args.map(a => typeof a === 'object' ? JSON.stringify(a) : a).join(' ') + '\n'); } catch (e) {}
};

const localSocial = createSocialWorker();
function createSocialWorker() {
    const supabase = getSupabaseForBot();
    if (!supabase) return null;
    return require('./local_social_worker').createWorker({
        supabase,
        secret: process.env.SUPABASE_SERVICE_ROLE_KEY,
        notify: text => sendTelegramAlert(text, { owner: true })
    });
}

const POSTS_FILE = path.join(__dirname, 'scheduled_posts.json');
const LOCK_FILE = path.join(__dirname, 'bot.lock');
const CHECK_INTERVAL_MS = 30000; // فحص ومزامنة كل 30 ثانية
const CRON_INTERVAL_MS = 60000;  // فحص وجدولة المنشورات السحابية كل 60 ثانية
const START_TIME = new Date();

let isProcessing = false;
let currentProcessingPostId = null;
let isShuttingDown = false;
let lastTelegramUpdateId = 0;

const CLIENT_CONFIG_PATH = path.join(__dirname, 'client_config.json');
let clientCfg = {};
if (fs.existsSync(CLIENT_CONFIG_PATH)) {
    try { clientCfg = JSON.parse(fs.readFileSync(CLIENT_CONFIG_PATH, 'utf8')); } catch (e) {}
}

function isGroupSharingEnabled() {
    try {
        if (fs.existsSync(CLIENT_CONFIG_PATH)) {
            const cfg = JSON.parse(fs.readFileSync(CLIENT_CONFIG_PATH, 'utf8'));
            return cfg.groups_sharing_enabled !== false;
        }
    } catch (e) {}
    return true;
}

function setGroupSharingEnabled(enabled) {
    try {
        let cfg = {};
        if (fs.existsSync(CLIENT_CONFIG_PATH)) {
            cfg = JSON.parse(fs.readFileSync(CLIENT_CONFIG_PATH, 'utf8'));
        }
        cfg.groups_sharing_enabled = enabled;
        fs.writeFileSync(CLIENT_CONFIG_PATH, JSON.stringify(cfg, null, 2), 'utf8');
        clientCfg = cfg;
        console.log(`⚙️ [إعدادات المجموعات] تم ضبط ميزة مشاركة الجروبات: ${enabled ? 'مفعلة ✅' : 'موقوفة مؤقتاً ⏸️'}`);
    } catch (e) {}
}
// الصفحات اللي البوت بينشر باسمها في الجروبات (بتتظبط من choose_pages.bat)
// بتتقري من جديد كل دورة، فأي تغيير بيسري من غير إعادة تشغيل
const DEFAULT_PAGES = [{ id: '1036372629556993', name: 'Raslans Marketing', url: 'https://www.facebook.com/RaslansMarketing', enabled: true }];
function loadEnabledPages() {
    try {
        const cfg = JSON.parse(fs.readFileSync(CLIENT_CONFIG_PATH, 'utf8'));
        if (Array.isArray(cfg.pages)) return cfg.pages.filter(p => p && p.id && p.enabled !== false);
    } catch (e) {}
    return DEFAULT_PAGES;
}
const PAGE_NAME = loadEnabledPages().map(p => p.name).join(' + ') || 'لا توجد صفحات مفعّلة';

console.log('======================================================');
console.log('🤖 بوت النشر الآلي في مجموعات فيسبوك (SocialFlow Bot)');
console.log('🚀 البوت نشط الآن ويعمل بصمت في الخلفية...');
console.log(`🏢 الصفحة الرسمية: ${PAGE_NAME}`);
console.log('======================================================\n');

// فحص وحفظ معرف العملية لمنع التشغيل المزدوج التلقائي
try {
    if (fs.existsSync(LOCK_FILE)) {
        try {
            const oldLock = JSON.parse(fs.readFileSync(LOCK_FILE, 'utf8'));
            if (oldLock && oldLock.pid && oldLock.pid !== process.pid) {
                try {
                    process.kill(oldLock.pid, 0); // فحص إذا كانت العملية السابقة ما زالت حية
                    console.log(`⚠️ [قفل التشغيل] هناك مثيل آخر للبوت يعمل بالفعل (PID: ${oldLock.pid}). إنهاء هذه العملية لمنع التضارب.`);
                    process.exit(0);
                } catch (e) {
                    console.log(`ℹ️ [قفل التشغيل] العملية السابقة (${oldLock.pid}) منتهية، سيتم بدء الجلسة الجديدة الآن.`);
                }
            }
        } catch (e) {}
    }
    fs.writeFileSync(LOCK_FILE, JSON.stringify({ pid: process.pid, startedAt: START_TIME.toISOString() }), 'utf8');
} catch (e) {}

// حساب مدة التشغيل بصيغة مقروءة
function formatUptime() {
    const diffMs = Date.now() - START_TIME.getTime();
    const mins = Math.floor(diffMs / 60000);
    const hours = Math.floor(mins / 60);
    if (hours > 0) {
        return `${hours} ساعة و ${mins % 60} دقيقة`;
    }
    return `${mins} دقيقة`;
}

// 1. 🟢 إشعار بدء التشغيل الفوري على تيليجرام
async function notifyStartup() {
    const startupMsg = `🟢 <b>بوت النشر الآلي لجروبات فيسبوك بدأ العمل الآن!</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━\n` +
        `💻 <b>حالة اللابتوب:</b> متصل ويعمل في الخلفية بنجاح.\n` +
        `🏢 <b>الصفحة الرسمية:</b> ${PAGE_NAME}\n` +
        `🤖 <b>الذكاء الاصطناعي:</b> Groq (openai/gpt-oss-120b) متصل وجاهز.\n` +
        `⏳ <b>نظام المراقبة:</b> يفحص المنشورات الجديدة والمجدولة كل 30 ثانية.\n\n` +
        `📢 <b>نظام المتابعة:</b> سأرسل لك إشعاراً قبل النشر، وتحديثاً فورياً مع كل جروب، وتقرير الإنجاز عند الانتهاء.\n\n` +
        `📱 <i>يمكنك إرسال كلمة <b>شغال؟</b> أو <b>/status</b> للبوت على تيليجرام للتأكد في أي وقت من هاتفك!</i>`;
    await sendTelegramAlert(startupMsg);
}

// 2. 🔴 إشعار التوقف المفاجئ أو الإغلاق
async function notifyShutdown(reason) {
    if (isShuttingDown) return;
    isShuttingDown = true;

    try {
        if (fs.existsSync(LOCK_FILE)) fs.unlinkSync(LOCK_FILE);
    } catch (e) {}

    const shutdownMsg = `🔴 <b>تنبيه: تم إيقاف بوت فيسبوك أو إغلاقه!</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━\n` +
        `⚠️ <b>الحالة:</b> متوقف حالياً عن العمل.\n` +
        `📌 <b>السبب:</b> ${reason}\n` +
        `⏰ <b>مدة التشغيل السابقة:</b> ${formatUptime()}\n\n` +
        `🔄 <b>لإعادة التشغيل:</b> اضغط نقرتين على أيقونة <code>تشغيل_بوت_الجروبات_التلقائي.bat</code> على سطح المكتب.`;
    
    console.log(`\n🛑 جاري إرسال إشعار التوقف للتيليجرام: ${reason}...`);
    await sendTelegramAlert(shutdownMsg);
}

// الاستماع لأحداث الإغلاق
async function handleExit(signal, reason) {
    console.log(`\n[${signal}] ${reason}...`);
    try {
        await notifyShutdown(reason);
    } catch (e) {
        console.error('Error sending shutdown notification:', e.message);
    }
    await new Promise(r => setTimeout(r, 1200));
    process.exit(0);
}

process.on('SIGINT', () => handleExit('SIGINT', 'تم إغلاق البوت يدوياً من المستخدم.'));
process.on('SIGTERM', () => handleExit('SIGTERM', 'تم إيقاف تشغيل اللابتوب أو إعادة التشغيل.'));
process.on('SIGHUP', () => handleExit('SIGHUP', 'تم تسجيل خروج المستخدم أو إغلاق الجلسة.'));

process.on('uncaughtException', async (err) => {
    console.error('\n💥 خطأ غير متوقع:', err);
    try {
        await notifyShutdown(`خطأ تقني غير متوقع: ${err.message || 'Error'}`);
    } catch (e) {}
    await new Promise(r => setTimeout(r, 1200));
    process.exit(1);
});

process.on('unhandledRejection', async (reason) => {
    console.warn('\n⚠️ تحذير unhandledRejection:', reason);
});

// 3. 💬 الرد التفاعلي على تيليجرام
async function pollTelegramCommands() {
    try {
        const botToken = process.env.TELEGRAM_BOT_TOKEN || '8946209406:AAFBRxNoA-bqkymvDddkOik2I6QUjMvRaa8';
        let res = await fetch(`https://api.telegram.org/bot${botToken}/getUpdates?offset=${lastTelegramUpdateId + 1}&timeout=0`).catch(() => null);
        if (!res || !res.ok) {
            res = await fetch(`https://agent.raslans.net/api/telegram/updates?offset=${lastTelegramUpdateId + 1}`).catch(() => null);
        }
        if (!res || !res.ok) return;

        const data = await res.json();

        if (data && data.ok && Array.isArray(data.result)) {
            for (const update of data.result) {
                lastTelegramUpdateId = update.update_id;
                const msg = update.message;
                if (!msg || !msg.text) continue;

                const text = msg.text.trim();
                console.log(`📩 رسالة جديدة على تيليجرام: "${text}" من ${msg.from?.first_name || 'مستخدم'}`);

                if (/^(تم الحل|تم التحقق|\/solved)$/.test(text)) {
                    if (localSocial) localSocial.solved().catch(e => console.error('Local social:', e.message));
                } else if (text === '/status' || text.includes('شغال') || text.includes('حالة') || text === 'status' || text === 'ازيك' || text === '/start' || text === '/help') {
                    const runningStatus = isProcessing 
                        ? `⏳ <b>جاري النشر في المجموعات حالياً!</b>` 
                        : `🟢 في وضع المراقبة التلقائية لأي منشور جديد`;

                    const statusReply = `🟢 <b>أنا شغال تمام ومستعد للمنشور القادم! 🚀</b>\n` +
                        `━━━━━━━━━━━━━━━━━━━━\n` +
                        `💻 اللابتوب متصل والبوت يعمل بصمت في الخلفية.\n` +
                        `⏱️ <b>مدة العمل:</b> ${formatUptime()}\n` +
                        `🏢 <b>الهوية النشطة:</b> ${PAGE_NAME}\n` +
                        `👥 <b>نشر الجروبات:</b> 🟢 مفعل وتلقائي مع أي منشور جديد.\n` +
                        `⚙️ <b>الوضع الحالي:</b> ${runningStatus}\n\n` +
                        `💡 <b>ملاحظة:</b> إذا أردت إيقاف أي منشور أثناء نشره، أرسل كلمة (<b>وقف</b>)، وسيتوقف فوراً ويتخطاه، ويكمل عمله التلقائي للمنشورات القادمة بدون أي تدخل منك!`;
                    await sendTelegramAlert(statusReply);
                    console.log('✅ تم الرد على استفسار الحالة على تيليجرام.');
                } else if (text === '/stop' || text.includes('وقف') || text.includes('توقف') || text.includes('ايقاف') || text.includes('إيقاف') || text === 'stop' || text === 'بس' || text === '/pause' || text.includes('الغاء') || text.includes('إلغاء')) {
                    const wasBoosterRunning = boosterService.getBoosterStatus().isRunning;
                    boosterService.stopBoosterCycle();

                    if (isProcessing || wasBoosterRunning) {
                        if (isProcessing) abortCurrentSharing();
                        if (currentProcessingPostId && fs.existsSync(POSTS_FILE)) {
                            try {
                                const posts = JSON.parse(fs.readFileSync(POSTS_FILE, 'utf8'));
                                const p = posts.find(x => x.id === currentProcessingPostId);
                                if (p) {
                                    p.groups_auto_shared = true;
                                    p.stopped_by_user = true;
                                    p.booster_auto_done = true;
                                    p.groups_shared_at = new Date().toISOString();
                                    fs.writeFileSync(POSTS_FILE, JSON.stringify(posts, null, 2), 'utf8');
                                }
                            } catch (e) {}
                        }
                        await sendTelegramAlert(
                            `🛑 <b>تم إيقاف العمليات وتخطي المنشور الحالي فوراً!</b>\n` +
                            `━━━━━━━━━━━━━━━━━━━━\n` +
                            `🚫 <b>المنشور الحالي:</b> تم إيقاف نشر الجروبات وتعزيز الحسابات وتخطيه نهائياً.\n` +
                            `🟢 <b>حالة البوت:</b> مستمر في العمل والمراقبة بالخلفية.\n` +
                            `🚀 <b>المنشورات القادمة:</b> بمجرد نزول أي منشور جديد، سيتولى البوت التعامل معه تلقائياً في موعده.`
                        );
                    } else {
                        if (fs.existsSync(POSTS_FILE)) {
                            try {
                                const posts = JSON.parse(fs.readFileSync(POSTS_FILE, 'utf8'));
                                const unshared = posts.find(p => p.status === 'PUBLISHED' && !p.groups_auto_shared);
                                if (unshared) {
                                    unshared.groups_auto_shared = true;
                                    unshared.stopped_by_user = true;
                                    fs.writeFileSync(POSTS_FILE, JSON.stringify(posts, null, 2), 'utf8');
                                }
                            } catch (e) {}
                        }
                        await sendTelegramAlert(
                            `🛑 <b>تم تأكيد إيقاف وتخطي المنشور!</b>\n` +
                            `━━━━━━━━━━━━━━━━━━━━\n` +
                            `🟢 <b>البوت يعمل بصورة طبيعية 100%:</b>\n` +
                            `سيتولى البوت نشر أي منشور جديد قادم تلقائياً في موعده دون أي تدخل منك.`
                        );
                    }
                    setGroupSharingEnabled(true);
                    console.log('🛑 تم استقبال أمر إيقاف المنشور الحالي وتخطيه، مع بقاء البوت فعالاً للمنشورات القادمة.');
                } else if (text === '/resume' || text.includes('شغل') || text.includes('تفعيل') || text.includes('استئناف') || text === '/enable') {
                    setGroupSharingEnabled(true);
                    await sendTelegramAlert(
                        `🟢 <b>البوت يعمل بنشاط وجاهز تماماً!</b>\n` +
                        `━━━━━━━━━━━━━━━━━━━━\n` +
                        `ℹ️ <b>تأكيد:</b> المنشور السابق الذي تم إيقافه <b>لن يُعاد نشره</b> نهائياً.\n` +
                        `🚀 البوت مستمر في مراقبة الجدولة، وبمجرد نزول أي منشور جديد سينشره في الجروبات تلقائياً في موعده بدون تدخل منك.`
                    );
                    console.log('▶️ تم الرد على استفسار resume / شغل.');
                } else if (text === '/share' || text.includes('انشر') || text === '/share_latest') {
                    if (isProcessing) {
                        await sendTelegramAlert('⚠️ <b>تنبيه:</b> البوت يقوم بعملية نشر حالياً بالفعل! يرجى الانتظار حتى تنتهي.');
                    } else {
                        setGroupSharingEnabled(true);
                        await sendTelegramAlert('⏳ <b>تم استلام أمر النشر!</b> جاري جلب المنشور وتجهيز الخطاف التسويقي لبدء المشاركة في الجروبات...');
                        try {
                            await syncPostsFromCloud();
                            const posts = JSON.parse(fs.readFileSync(POSTS_FILE, 'utf8'));
                            const published = posts.filter(p => p.status === 'PUBLISHED' && p.content && p.content.length > 20);
                            const pool = published.length > 0 ? published : posts.filter(p => p.content && p.content.length > 20);
                            const validPosts = [...pool]
                                .sort((a,b) => new Date(b.publishedAt || b.createdAt || 0) - new Date(a.publishedAt || a.createdAt || 0));
                            if (validPosts.length > 0) {
                                const target = validPosts[0];
                                const postUrl = getValidPostUrl(target);
                                isProcessing = true;
                                shareToGroups({ url: postUrl, content: target.content, hook: target.content })
                                    .finally(() => { isProcessing = false; });
                            } else {
                                await sendTelegramAlert('❌ لم يتم العثور على منشورات متاحة للنشر.');
                            }
                        } catch (err) {
                            await sendTelegramAlert('❌ خطأ أثناء بدء النشر: ' + err.message);
                            isProcessing = false;
                        }
                    }
                }
            }
        }
    } catch (e) {}
}

// دالة مساعدة لاستخراج رابط فيسبوك الصحيح للمنشور
function getValidPostUrl(post) {
    const rawIdSuffix = String(post.id || '').replace(/^post_/, '');
    const pageBase = post.pageId ? `https://www.facebook.com/${post.pageId}` : 'https://www.facebook.com/RaslansMarketing';
    const fbPostId = post.publishResults?.facebook?.feed?.post_id || post.publishResults?.facebook?.post_id || post.publishResults?.facebook?.id || post.publishResults?.facebook?.feed?.id;
    if (fbPostId) {
        const cleanId = String(fbPostId).includes('_') ? String(fbPostId).split('_')[1] : String(fbPostId);
        if (/^\d+$/.test(cleanId)) {
            return `${pageBase}/posts/${cleanId}`;
        }
    }
    if (post.postUrl && post.postUrl.startsWith('http') && !post.postUrl.includes('post_') && (!rawIdSuffix || !post.postUrl.endsWith('/' + rawIdSuffix))) {
        return post.postUrl;
    }
    if (/^\d+$/.test(rawIdSuffix)) {
        return `${pageBase}/posts/${rawIdSuffix}`;
    }
    return post.postUrl || pageBase;
}

// 3.9 👀 مراقبة الصفحات المفعّلة: أي بوست يتنشر على الصفحة من فيسبوك مباشرة يدخل نفس طابور المشاركة
const PAGE_WATCH_STATE = path.join(__dirname, 'page_watch_state.json');
let lastPageWatchAt = 0;

async function watchPagesForExternalPosts() {
    if (Date.now() - lastPageWatchAt < 60 * 1000) return; // مرة كل دقيقة
    lastPageWatchAt = Date.now();
    try {
        const pages = loadEnabledPages();
        if (pages.length === 0) return;
        let state = {};
        try { state = JSON.parse(fs.readFileSync(PAGE_WATCH_STATE, 'utf8')); } catch (e) {}
        let posts = [];
        try { posts = JSON.parse(fs.readFileSync(POSTS_FILE, 'utf8')); } catch (e) {}

        // أرقام بوستات فيسبوك اللي الموقع نشرها أو اللي اتسجلت قبل كده (عشان مانكررش)
        const known = new Set();
        for (const p of posts) {
            const gid = getGraphPostId(p);
            if (gid) known.add(gid);
            if (p.externalGraphId) known.add(p.externalGraphId);
        }

        let added = 0;
        for (const pg of pages) {
            const pid = String(pg.id);
            // أول مرة نشوف الصفحة: نبدأ من دلوقتي (مش هنشارك بوستات قديمة)
            if (!state[pid]) { state[pid] = { since: new Date().toISOString() }; continue; }
            const token = await getPageTokenForBot(pid, pg.userId);
            if (!token) continue;
            const res = await fetch('https://graph.facebook.com/v21.0/' + pid + '/posts?fields=id,message,created_time,permalink_url&limit=10', { headers: { Authorization: 'Bearer ' + token } });
            const data = await res.json();
            if (!Array.isArray(data.data)) continue;
            const since = new Date(state[pid].since).getTime();
            for (const fp of data.data) {
                const created = new Date(fp.created_time).getTime();
                if (created <= since) continue;
                if (Date.now() - created < 90 * 1000) continue; // نسيب فرصة لموقعنا يسجّل بوسته الأول
                if (known.has(fp.id)) continue;
                known.add(fp.id);
                posts.unshift({
                    id: 'fb_' + fp.id,
                    externalGraphId: fp.id,
                    source: 'facebook',
                    status: 'PUBLISHED',
                    pageId: pid,
                    content: fp.message || '',
                    publishedAt: fp.created_time,
                    createdAt: fp.created_time,
                    postUrl: fp.permalink_url,
                    publishResults: { facebook: { id: fp.id } }
                });
                added++;
                console.log(`👀 [Page Watch] بوست جديد اتنشر على ${pg.name} من بره الموقع: ${fp.id}`);
            }
        }
        if (added > 0) fs.writeFileSync(POSTS_FILE, JSON.stringify(posts, null, 2), 'utf8');
        fs.writeFileSync(PAGE_WATCH_STATE, JSON.stringify(state, null, 2), 'utf8');
    } catch (e) {
        console.warn('[Page Watch] تعذر فحص بوستات الصفحات:', e.message);
    }
}

// 4. 🔄 مزامنة المنشورات من السيرفر السحابي (Supabase عبر API)
async function syncPostsFromCloud() {
    try {
        const res = await fetch('https://agent.raslans.net/api/scheduled?all=true', { signal: AbortSignal.timeout(12000) });
        if (!res.ok) return;
        const cloudPosts = await res.json();
        if (!Array.isArray(cloudPosts) || cloudPosts.length === 0) return;

        let localPosts = [];
        if (fs.existsSync(POSTS_FILE)) {
            try { localPosts = JSON.parse(fs.readFileSync(POSTS_FILE, 'utf8')); } catch (e) {}
        }

        let updated = false;
        for (const cp of cloudPosts) {
            const idx = localPosts.findIndex(lp => lp.id === cp.id);
            if (idx === -1) {
                localPosts.unshift(cp);
                updated = true;
            } else {
                const current = localPosts[idx];
                const wasShared = current.groups_auto_shared || cp.groups_auto_shared;
                const resolvedUrl = (cp.publishResults?.facebook?.post_id || cp.publishResults?.facebook?.id)
                    ? getValidPostUrl(cp)
                    : (cp.postUrl || getValidPostUrl(cp) || current.postUrl);
                localPosts[idx] = {
                    ...cp,
                    groups_auto_shared: wasShared,
                    groups_shared_at: current.groups_shared_at || cp.groups_shared_at,
                    groups_shared_count: current.groups_shared_count || cp.groups_shared_count,
                    booster_auto_done: current.booster_auto_done || cp.booster_auto_done,
                    postUrl: resolvedUrl
                };
                if (current.status !== cp.status || current.groups_auto_shared !== wasShared) {
                    updated = true;
                }
            }
        }

        if (updated) {
            fs.writeFileSync(POSTS_FILE, JSON.stringify(localPosts, null, 2), 'utf8');
            console.log(`🔄 [Cloud Sync] تم تحديث وتزامن المنشورات من السيرفر السحابي.`);
        }
    } catch (e) {}
}

// 5. ⏰ تحفيز الجدولة السحابية لنشر أي بوست حان وقته تلقائياً في السيرفر
async function triggerCloudScheduler() {
    try {
        const res = await fetch('https://agent.raslans.net/api/cron', { signal: AbortSignal.timeout(20000) });
        const data = await res.json();
        if (data && data.publishedCount > 0) {
            console.log(`⏰ [Cloud Cron] تم نشر ${data.publishedCount} منشور مجدول في وقته تلقائياً!`);
            await syncPostsFromCloud();
        }
    } catch (e) {}
}

// 5.5 🌐 مزامنة صفحات وجروبات النشر من موقع agent.raslans.net
// أي حساب في الموقع فعّل صفحات للنشر في الجروبات، البوت ده بيخدمه (حساب فيسبوك اللي في بروفايل البوت لازم يكون أدمن على الصفحة).
function getSupabaseForBot() {
    if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return null;
    const { createClient } = require('@supabase/supabase-js');
    return createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
}

let pendingGroupScans = [];
let pendingBotLogin = null; // حساب طلب من الموقع فتح نافذة دخول فيسبوك
let lastBotHeartbeatAt = 0;

// تيليجرام الصفحة: الخاص بيها لو اتحدد في الموقع، وإلا تيليجرام الحساب، وإلا تيليجرام الجهاز (null)
function resolvePageTelegram(share, accCfg, pageId) {
    // كل صفحة ليها تيليجرام خاص بيها بس: من غيره مفيش إشعارات للصفحة (مافيش رجوع لتيليجرام تاني)
    const own = share.pageTelegram && share.pageTelegram[pageId];
    if (own && own.chatId && own.botToken) return { chatId: String(own.chatId), botToken: own.botToken };
    return { disabled: true };
}

// توكن الصفحة عشان نجيب روابط المشاركات من فيسبوك (من توكن صاحب الحساب في الموقع)
const pageTokenCache = new Map();
async function getPageTokenForBot(pageId, userId) {
    const hit = pageTokenCache.get(pageId);
    if (hit && Date.now() - hit.at < 30 * 60 * 1000) return hit.token;
    const sb = getSupabaseForBot();
    if (!sb || !userId) return null;
    try {
        const { data: row } = await sb.from('user_profiles').select('meta_access_token, selected_pages').eq('id', userId).maybeSingle();
        let token = null;
        if (row && row.meta_access_token) {
            const r = await fetch('https://graph.facebook.com/v21.0/' + pageId + '?fields=access_token', { headers: { Authorization: 'Bearer ' + String(row.meta_access_token).trim() } });
            const d = await r.json();
            token = d.access_token || null;
        }
        if (!token && row) {
            const p = (row.selected_pages || []).find(x => String(x && x.id) === String(pageId));
            token = (p && p.access_token) || null;
        }
        if (token) pageTokenCache.set(pageId, { token, at: Date.now() });
        return token;
    } catch (e) {
        return null;
    }
}

// حالة الفيديو على فيسبوك ورقم بوسته الحقيقي: المشاركة في الجروبات تبدأ بعد ظهوره فقط
async function getVideoInfo(post, token) {
    const fb = post.publishResults?.facebook || {};
    const videoId = fb.feed?.id || fb.id;
    if (!videoId || !token) return { ready: false, reason: 'بيانات الفيديو أو الصفحة غير متاحة' };
    try {
        const res = await fetch(`https://graph.facebook.com/v21.0/${videoId}?fields=status,post_id`, { headers: { Authorization: 'Bearer ' + token } });
        const d = await res.json();
        if (d.error) return { ready: false, reason: d.error.message };
        const ready = d.status?.video_status === 'ready' && Boolean(d.post_id);
        const postId = String(d.post_id || '').split('_').pop();
        return { ready, reason: d.status?.video_status || 'غير معروف', postId, ids: [postId, String(videoId)], url: `https://www.facebook.com/${post.pageId}/posts/${postId}` };
    } catch (e) {
        return { ready: false, reason: e.message };
    }
}

function getGraphPostId(post) {
    const fbPostId = post.publishResults?.facebook?.feed?.post_id || post.publishResults?.facebook?.post_id || post.publishResults?.facebook?.id || post.publishResults?.facebook?.feed?.id;
    if (!fbPostId || !post.pageId) return null;
    const cleanId = String(fbPostId).includes('_') ? String(fbPostId).split('_')[1] : String(fbPostId);
    return /^\d+$/.test(cleanId) ? post.pageId + '_' + cleanId : null;
}

// ملخص نشاط الصفحة من تحليل الموقع اللي في الرد التلقائي (اسم المشروع، المجال، الخدمات، توجيهات إضافية)
function buildBusinessProfile(arc, pageId, pageName) {
    const pc = (arc && arc.pages && arc.pages[pageId]) || null;
    if (!pc) return { pageName: pageName || '', hasSiteAnalysis: false };
    const services = Array.isArray(pc.services)
        ? pc.services.slice(0, 20).map(x => ({ name: String(x.name || '').slice(0, 120), details: String(x.details || '').slice(0, 300) })).filter(x => x.name)
        : [];
    return {
        pageName: pageName || '',
        projectName: String(pc.projectName || '').slice(0, 150),
        niche: String(pc.niche || '').slice(0, 600),
        services,
        customPrompt: String(pc.customPrompt || '').slice(0, 1500),
        hasSiteAnalysis: Boolean(pc.niche || services.length)
    };
}

async function syncGroupShareSettingsFromSite() {
    try {
        const sb = getSupabaseForBot();
        if (!sb) return;
        const cfg = JSON.parse(fs.readFileSync(CLIENT_CONFIG_PATH, 'utf8'));

        const { data: rows, error } = await sb.from('user_profiles').select('id, selected_pages, auto_reply_config');
        if (error || !Array.isArray(rows)) return;
        const accounts = rows.filter(r => r.auto_reply_config && r.auto_reply_config.group_share);
        if (accounts.length === 0) return; // لسه محدش حفظ من الموقع: نسيب الإعدادات المحلية

        const oldPages = Array.isArray(cfg.pages) ? cfg.pages : [];
        const pagesById = new Map();
        const scans = [];
        let groupsPerPost = 8;
        let showBrowser = false;

        for (const acc of accounts) {
            const share = acc.auto_reply_config.group_share;
            const login = share.botLogin;
            if (login?.status === 'requested' && Date.now() - new Date(login.requestedAt).getTime() < 10 * 60 * 1000) pendingBotLogin = acc.id;
            const enabledIds = new Set((share.enabledPageIds || []).map(String));
            const pageGroups = share.pageGroups || {};
            const scanReq = share.scanRequests || {};
            if (enabledIds.size > 0) {
                groupsPerPost = share.groupsPerPost || groupsPerPost;
                showBrowser = showBrowser || share.showBrowser === true;
            }
            for (const p of (acc.selected_pages || [])) {
                if (!p || !p.id) continue;
                const id = String(p.id);
                const enabled = enabledIds.has(id);
                const old = oldPages.find(o => String(o.id) === id);
                const pg = pageGroups[id] || {};
                const entry = {
                    id,
                    name: p.name || old?.name || id,
                    url: old?.url || `https://www.facebook.com/${id}`,
                    enabled,
                    userId: acc.id,
                    groupsPerPost: share.groupsPerPost || 8,
                    selectedGroups: Array.isArray(pg.selected) ? pg.selected : [],
                    telegram: resolvePageTelegram(share, acc.auto_reply_config, id),
                    // كلام المشاركة: "exact" = كلام البوست زي ما هو، "ai" = كابشن وهاشتاجات من تحليل الموقع
                    captionMode: (share.pageCaptionMode && share.pageCaptionMode[id]) === 'exact' ? 'exact' : 'ai',
                    businessProfile: buildBusinessProfile(acc.auto_reply_config, id, p.name)
                };
                const prev = pagesById.get(id);
                if (!prev || (!prev.enabled && enabled)) pagesById.set(id, entry);

                // فحص الجروبات: أول مرة الصفحة تتفعّل، أو لما المستخدم يدوس "تحديث قائمة الجروبات"
                const requestedAt = scanReq[id] ? new Date(scanReq[id]).getTime() : 0;
                const scannedAt = pg.scannedAt ? new Date(pg.scannedAt).getTime() : 0;
                if (enabled && (!scannedAt || requestedAt > scannedAt)) {
                    scans.push({ userId: acc.id, page: entry });
                }
            }
        }

        const pages = Array.from(pagesById.values());
        const next = { ...cfg, pages, groups_per_post: groupsPerPost, show_browser: showBrowser };
        if (JSON.stringify(next) !== JSON.stringify(cfg)) {
            fs.writeFileSync(CLIENT_CONFIG_PATH, JSON.stringify(next, null, 2), 'utf8');
            clientCfg = next;
            const on = pages.filter(p => p.enabled).map(p => `${p.name} (${p.selectedGroups.length ? p.selectedGroups.length + ' جروب مختار' : 'كل الجروبات'})`).join('، ') || 'ولا صفحة';
            console.log(`🌐 [Site Sync] صفحات النشر من الموقع: ${on} | ${groupsPerPost} جروب لكل بوست | معاينة حية: ${showBrowser ? 'نعم' : 'لا'}`);
        }
        pendingGroupScans = scans;

        // نبض البوت: كل 5 دقايق نسجّل في الحسابات إن البوت شغال (الموقع بيعرضه)
        if (Date.now() - lastBotHeartbeatAt > 5 * 60 * 1000) {
            lastBotHeartbeatAt = Date.now();
            for (const acc of accounts) {
                try {
                    const { data: fresh } = await sb.from('user_profiles').select('auto_reply_config').eq('id', acc.id).maybeSingle();
                    const fc = (fresh && fresh.auto_reply_config) || {};
                    if (!fc.group_share) continue;
                    fc.group_share.botSeenAt = new Date().toISOString();
                    await sb.from('user_profiles').update({ auto_reply_config: fc }).eq('id', acc.id);
                } catch (e) {}
            }
        }
    } catch (e) {
        console.warn('[Site Sync] تعذر مزامنة صفحات النشر من الموقع:', e.message);
    }
}

async function saveGroupShare(userId, change) {
    const sb = getSupabaseForBot();
    if (!sb) return;
    const { data } = await sb.from('user_profiles').select('auto_reply_config').eq('id', userId).maybeSingle();
    const cfg = data?.auto_reply_config;
    if (!cfg?.group_share) return;
    change(cfg.group_share);
    await sb.from('user_profiles').update({ auto_reply_config: cfg }).eq('id', userId);
}

// زر "تسجيل دخول البوت" في الموقع: نفتح النافذة هنا، ولما تتقفل نتأكد من الدخول ونطلب قراءة الجروبات
async function runBotLogin() {
    const userId = pendingBotLogin;
    pendingBotLogin = null;
    const setStatus = status => saveGroupShare(userId, s => { s.botLogin = { ...s.botLogin, status, at: new Date().toISOString() }; });
    try {
        console.log('🔑 [Bot Login] فتح نافذة دخول فيسبوك بطلب من الموقع...');
        await setStatus('open');
        await openLoginWindow();
        const ok = await isFacebookLoggedIn();
        console.log(ok ? '✅ [Bot Login] البوت مسجّل دخول فيسبوك.' : '⚠️ [Bot Login] النافذة اتقفلت من غير تسجيل دخول.');
        await saveGroupShare(userId, s => {
            const at = new Date().toISOString();
            s.botLogin = { ...s.botLogin, status: ok ? 'done' : 'not_logged_in', at };
            if (ok) s.scanRequests = { ...s.scanRequests, ...Object.fromEntries((s.enabledPageIds || []).map(id => [String(id), at])) };
        });
    } catch (e) {
        console.error('[Bot Login]', e.message);
        await setStatus('failed').catch(() => {});
    }
}

// تشغيل فحص الجروبات المطلوب ورفع القائمة للموقع
async function runPendingGroupScans() {
    if (pendingGroupScans.length === 0) return;
    const sb = getSupabaseForBot();
    if (!sb) return;
    const job = pendingGroupScans.shift();
    console.log(`🔎 [Group Scan] جاري قراءة الجروبات اللي صفحة ${job.page.name} منضمة ليها...`);

    let result;
    try {
        result = await scanPageGroups(job.page);
    } catch (e) {
        result = { success: false, error: e.message, groups: [] };
    }

    try {
        const { data: row } = await sb.from('user_profiles').select('auto_reply_config').eq('id', job.userId).maybeSingle();
        const cfg = (row && row.auto_reply_config) || {};
        cfg.group_share = cfg.group_share || {};
        cfg.group_share.pageGroups = cfg.group_share.pageGroups || {};
        const prev = cfg.group_share.pageGroups[job.page.id] || {};
        cfg.group_share.pageGroups[job.page.id] = {
            ...prev,
            available: result.success ? result.groups : (prev.available || []),
            scannedAt: new Date().toISOString(),
            scanError: result.success ? null : (result.error || 'SCAN_FAILED')
        };
        await sb.from('user_profiles').update({ auto_reply_config: cfg }).eq('id', job.userId);
    } catch (e) {
        console.warn('[Group Scan] تعذر رفع قائمة الجروبات للموقع:', e.message);
    }

    if (result.success) {
        console.log(`✅ [Group Scan] ${job.page.name}: لقيت ${result.groups.length} جروب ورفعتهم للموقع.`);
    } else {
        console.warn(`⚠️ [Group Scan] ${job.page.name}: فشل الفحص (${result.error}).`);
        if (result.error === 'NOT_LOGGED_IN') {
            await sendTelegramAlert(`⚠️ <b>بوت الجروبات مش مسجّل دخول فيسبوك</b>\nمش قادر أقرا جروبات صفحة ${job.page.name}.\nمن الموقع: النشر في الجروبات ← تسجيل دخول البوت، وادخل بالحساب اللي بيدير الصفحة.`);
        }
    }
}

// 6. 🔍 فحص ومشاركة المنشورات المنشورة في الجروبات تلقائياً
async function checkAndSharePendingPosts() {
    if (isProcessing) return;
    await syncGroupShareSettingsFromSite();
    if (pendingBotLogin) {
        isProcessing = true;
        try { await runBotLogin(); } finally { isProcessing = false; }
        return;
    }
    if (pendingGroupScans.length > 0) {
        isProcessing = true;
        try { while (pendingGroupScans.length > 0) await runPendingGroupScans(); } finally { isProcessing = false; }
        return;
    }
    if (!isGroupSharingEnabled()) {
        return;
    }

    // مزامنة أحدث حالة من السحابة أولاً
    await syncPostsFromCloud();
    // البوستات اللي اتنشرت على الصفحة من فيسبوك مباشرة (بره الموقع)
    await watchPagesForExternalPosts();

    if (!fs.existsSync(POSTS_FILE)) return;

    try {
        const posts = JSON.parse(fs.readFileSync(POSTS_FILE, 'utf8'));
        const now = Date.now();
        const MAX_POST_AGE_MS = 3 * 60 * 60 * 1000; // معالجة المنشورات الحديثة فقط (آخر 3 ساعات)
        const enabledPages = loadEnabledPages();
        const enabledPageIds = new Set(enabledPages.map(p => String(p.id)));
        const boosterEnabled = clientCfg.booster_enabled === true || (() => {
            try { return JSON.parse(fs.readFileSync(CLIENT_CONFIG_PATH, 'utf8')).booster_enabled === true; } catch (e) { return false; }
        })();

        // البحث عن أي منشور جديد منشور رسمياً على صفحة من الصفحات المختارة ولم يُشارك بعد
        const targetPost = posts.find(p => {
            if (p.status !== 'PUBLISHED') return false;
            // منشور X أو لينكدإن أو انستجرام فقط: لا يوجد بوست فيسبوك يُشارك في الجروبات
            if (Array.isArray(p.platforms) && p.platforms.length > 0 && !p.platforms.includes('facebook')) return false;
            if (!enabledPageIds.has(String(p.pageId || ''))) return false;
            // ستوري فقط: لا يوجد بوست على الصفحة يُشارك في الجروبات
            if (Array.isArray(p.facebookPlacements) && p.facebookPlacements.length > 0 && !p.facebookPlacements.includes('feed')) return false;
            const postTime = new Date(p.publishedAt || p.createdAt || 0).getTime();
            const isRecent = (now - postTime) < MAX_POST_AGE_MS;

            // إذا كان المنشور قديماً جداً (أكثر من 3 ساعات)، نعلّمه كمكتمل لتفادي تكراره
            if (!isRecent) {
                p.booster_auto_done = true;
                p.groups_auto_shared = true;
                return false;
            }

            if (p.groups_retry_after && now < new Date(p.groups_retry_after).getTime()) {
                return !p.booster_auto_done;
            }

            return !p.groups_auto_shared || (boosterEnabled && !p.booster_auto_done);
        });

        if (targetPost) {
            isProcessing = true;
            currentProcessingPostId = targetPost.id;
            console.log(`\n📢 تم اكتشاف منشور جديد: ${targetPost.id}`);

            const postUrl = getValidPostUrl(targetPost);
            const postContent = targetPost.content || '';

            console.log(`🔗 رابط المنشور: ${postUrl}`);

            // 1. 🚀 تشغيل معزز التفاعل التلقائي بالحسابات المتعددة وتوليد تعليقات Groq AI
            const boosterCfg = boosterService.loadBoosterConfig();
            // المعزز بيستخدم حسابات شخصية، فموقوف إلا لو booster_enabled = true في client_config.json
            if (boosterEnabled && boosterCfg.autoBoostNewPosts && !targetPost.booster_auto_done) {
                console.log(`🚀 [Auto-Booster] بدء تعزيز المنشور تلقائياً بالحسابات المتعددة وتوليد تعليقات Groq AI...`);
                try {
                    await sendTelegramAlert(
                        `🚀 <b>تم اكتشاف منشور جديد!</b>\n` +
                        `━━━━━━━━━━━━━━━━━━━━\n` +
                        `🤖 <b>بدء التفاعل الآلي الذكي:</b>\n` +
                        `👍 إعجابات + 💬 تعليقات فريدة بذكاء Groq AI + 🔄 مشاركات للحسابات الشخصية.`
                    );
                    await boosterService.startBoosterCycle({
                        postUrls: [postUrl],
                        postContent: postContent,
                        useGroqAi: boosterCfg.useGroqAi !== false,
                        doLike: boosterCfg.doLike !== false,
                        doComment: boosterCfg.doComment !== false,
                        doShare: boosterCfg.doShare !== false,
                        randomizeTasks: boosterCfg.randomizeTasks !== false,
                        conversationThreads: boosterCfg.conversationThreads !== false,
                        isHeadless: !boosterCfg.showBrowser
                    });
                    targetPost.booster_auto_done = true;
                    targetPost.booster_done_at = new Date().toISOString();
                    fs.writeFileSync(POSTS_FILE, JSON.stringify(posts, null, 2), 'utf8');
                } catch (bErr) {
                    console.warn('⚠️ تعذر تشغيل المعزز التلقائي:', bErr.message);
                }
            }

            // 2. 📢 النشر في مجموعات فيسبوك (AI Hunter Groups)
            if (!targetPost.groups_auto_shared && isGroupSharingEnabled()) {
                const pageCfg = enabledPages.find(pg => String(pg.id) === String(targetPost.pageId));
                const pageToken = pageCfg ? await getPageTokenForBot(String(pageCfg.id), pageCfg.userId) : null;
                let video = null;
                if (String(targetPost.mediaType || '').startsWith('video')) {
                    video = await getVideoInfo(targetPost, pageToken);
                    if (!video.ready) {
                        // فيسبوك ما زال يعالج الفيديو، فالبوست غير ظاهر على الصفحة بعد
                        targetPost.groups_retry_after = new Date(Date.now() + 2 * 60 * 1000).toISOString();
                        fs.writeFileSync(POSTS_FILE, JSON.stringify(posts, null, 2), 'utf8');
                        console.log(`⏳ الفيديو ${targetPost.id} لم يجهز على فيسبوك بعد (${video.reason})، سأعيد الفحص بعد دقيقتين.`);
                        return;
                    }
                }
                const result = await shareToGroups({
                    video,
                    url: video ? video.url : postUrl,
                    content: postContent,
                    hook: postContent,
                    pageCfg,
                    exactText: Boolean(pageCfg && pageCfg.captionMode === 'exact'),
                    businessProfile: pageCfg ? pageCfg.businessProfile : null,
                    selectedGroups: pageCfg && Array.isArray(pageCfg.selectedGroups) ? pageCfg.selectedGroups : [],
                    graphPostId: video ? `${targetPost.pageId}_${video.postId}` : getGraphPostId(targetPost),
                    pageToken,
                    targetCount: pageCfg && pageCfg.groupsPerPost ? pageCfg.groupsPerPost : undefined
                });

                if (result && (result.count > 0 || result.stoppedByUser || (targetPost.groups_retry_count || 0) >= 2)) {
                    targetPost.groups_auto_shared = true;
                    targetPost.groups_shared_at = new Date().toISOString();
                    targetPost.groups_shared_count = result.count || 0;
                    delete targetPost.groups_retry_after;
                    if (result.stoppedByUser) targetPost.stopped_by_user = true;
                    fs.writeFileSync(POSTS_FILE, JSON.stringify(posts, null, 2), 'utf8');
                    console.log(`✅ تم تحديث حالة المنشور بنجاح (تم النشر في الجروبات: ${targetPost.groups_shared_count}).`);

                    // مزامنة حالة النشر في قاعدة بيانات Supabase أيضاً
                    if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) {
                        try {
                            const { createClient } = require('@supabase/supabase-js');
                            const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
                            const { data: dbRow } = await sb.from('scheduled_posts').select('post_results').eq('id', targetPost.id).maybeSingle();
                            if (dbRow) {
                                const updatedPostResults = {
                                    ...(dbRow.post_results || {}),
                                    groups_auto_shared: true,
                                    groups_shared_at: targetPost.groups_shared_at,
                                    groups_shared_count: targetPost.groups_shared_count,
                                    booster_auto_done: targetPost.booster_auto_done
                                };
                                await sb.from('scheduled_posts').update({ post_results: updatedPostResults }).eq('id', targetPost.id);
                            }
                        } catch (sbErr) {
                            console.warn('Could not sync group share to Supabase:', sbErr.message);
                        }
                    }
                } else {
                    targetPost.groups_retry_count = (targetPost.groups_retry_count || 0) + 1;
                    targetPost.groups_retry_after = new Date(Date.now() + 5 * 60 * 1000).toISOString();
                    fs.writeFileSync(POSTS_FILE, JSON.stringify(posts, null, 2), 'utf8');
                    console.warn(`⚠️ لم تنجح أي مشاركة في هذه المحاولة؛ ستتم إعادة المحاولة تلقائياً بعد 5 دقائق (${targetPost.groups_retry_count}/2).`);
                }
            } else if (!isGroupSharingEnabled()) {
                targetPost.groups_auto_shared = true;
                fs.writeFileSync(POSTS_FILE, JSON.stringify(posts, null, 2), 'utf8');
            }
        }
    } catch (err) {
        console.error('❌ خطأ أثناء فحص ومشاركة المنشورات:', err.message);
    } finally {
        isProcessing = false;
        currentProcessingPostId = null;
    }
}

// بدء التشغيل وإرسال إشعار الترحيب
notifyStartup().then(() => {
    console.log('✅ تم إرسال إشعار بدء التشغيل إلى التيليجرام.');
});

// تفعيل الفحص الدوري
setInterval(checkAndSharePendingPosts, CHECK_INTERVAL_MS);
setInterval(triggerCloudScheduler, CRON_INTERVAL_MS);
setInterval(pollTelegramCommands, 6000);
// X ولينكدإن: طابور مستقل بمتصفح مستقل، فلا يتعطل بسبب مشاركة الجروبات
if (localSocial) setInterval(() => localSocial.tick(), 60000);

// تشغيل دورة الفحص الأولى فوراً
checkAndSharePendingPosts();
triggerCloudScheduler();
