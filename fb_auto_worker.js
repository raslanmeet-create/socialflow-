let puppeteerInstance = null;
async function getPuppeteer() {
    if (!puppeteerInstance) {
        try {
            const dynamicImport = new Function('specifier', 'return import(specifier)');
            const mod = await dynamicImport('puppeteer-core');
            puppeteerInstance = mod.default || mod;
        } catch (e) {
            console.error('Puppeteer dynamic load failed in fb_auto_worker:', e.message);
            throw new Error('تعذر تحميل محرك المتصفح Puppeteer.');
        }
    }
    return puppeteerInstance;
}
const fs = require('fs');
const path = require('path');
require('dotenv').config();

const os = require('os');

const CLIENT_CONFIG_PATH = path.join(__dirname, 'client_config.json');
let clientCfg = {};
if (fs.existsSync(CLIENT_CONFIG_PATH)) {
    try { clientCfg = JSON.parse(fs.readFileSync(CLIENT_CONFIG_PATH, 'utf8')); } catch (e) {}
}

const CHROME_PATHS = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(os.homedir(), 'AppData', 'Local', 'Google', 'Chrome', 'Application', 'chrome.exe')
];
const CHROME_PATH = CHROME_PATHS.find(p => fs.existsSync(p)) || CHROME_PATHS[0];
const SESSION_DIR = path.join(os.homedir(), '.fb_bot_profile');
const CLEAN_GROUPS_PATH = path.join(__dirname, 'clean_groups.json');
const CUSTOM_GROUPS_PATH = path.join(__dirname, 'custom_groups.json');
const CONFIG_PATH = path.join(__dirname, 'auto_reply_config.json');
const HISTORY_PATH = path.join(__dirname, 'share_history.json');
const ROTATION_STATE_PATH = path.join(__dirname, 'group_rotation_state.json');

const isClient = Boolean(clientCfg.client_id);
const BOT_TOKEN_DEFAULT = clientCfg.telegram_bot_token || (!isClient ? (process.env.TELEGRAM_BOT_TOKEN || '8946209406:AAFBRxNoA-bqkymvDddkOik2I6QUjMvRaa8') : '');
const CHAT_ID_DEFAULT = clientCfg.telegram_chat_id || (!isClient ? (process.env.TELEGRAM_CHAT_ID || '1077637435') : '');
const GROQ_API_KEY = (!isClient ? (process.env.GROQ_API_KEY || '') : '') || clientCfg.groq_api_key || '';
const PAGE_NAME = clientCfg.page_name || (!isClient ? 'Raslans Marketing - رسلان للتسويق' : 'صفحتك على فيسبوك');

// ========================================================
// 🏢 دعم أكثر من صفحة تجارية: الصفحة النشطة تتحدد مع كل منشور
// ========================================================
const DEFAULT_PAGE = {
    id: '1036372629556993',
    name: 'Raslans Marketing',
    url: 'https://www.facebook.com/RaslansMarketing'
};
let activePage = { ...DEFAULT_PAGE };

function normalizePageCfg(pageCfg) {
    if (!pageCfg || !pageCfg.id) return { ...DEFAULT_PAGE };
    return {
        id: String(pageCfg.id),
        name: pageCfg.name || 'الصفحة',
        url: (pageCfg.url && pageCfg.url.startsWith('http')) ? pageCfg.url.replace(/\/+$/, '') : `https://www.facebook.com/${pageCfg.id}`
    };
}

// سجل التدوير والتاريخ منفصل لكل صفحة (صفحة رسلان تحتفظ بملفاتها القديمة)
function rotationStatePath() {
    return activePage.id === DEFAULT_PAGE.id ? ROTATION_STATE_PATH : path.join(__dirname, `group_rotation_state_${activePage.id}.json`);
}
function historyPath() {
    return activePage.id === DEFAULT_PAGE.id ? HISTORY_PATH : path.join(__dirname, `share_history_${activePage.id}.json`);
}

function showBrowserLive() {
    try { return JSON.parse(fs.readFileSync(CLIENT_CONFIG_PATH, 'utf8')).show_browser === true; } catch (e) { return false; }
}

// عدد الجروبات لكل منشور (من client_config.json، الافتراضي 8)
function groupsPerPost() {
    try {
        const cfg = JSON.parse(fs.readFileSync(CLIENT_CONFIG_PATH, 'utf8'));
        const n = Number(cfg.groups_per_post);
        if (n >= 1 && n <= 30) return Math.floor(n);
    } catch (e) {}
    return 8;
}

let isAbortRequested = false;
let activeBrowser = null;

function abortCurrentSharing() {
    isAbortRequested = true;
    console.log('🛑 [Abort Signal] تم استلام أمر إيقاف النشر من المستخدم.');
    if (activeBrowser) {
        try { activeBrowser.close(); } catch (e) {}
    }
}

// تيليجرام الصفحة الحالية (لو الصفحة ليها تيليجرام خاص بيها من الموقع)، وإلا تيليجرام الحساب/الجهاز
let activeTelegram = null;

async function sendTelegramAlert(text, { owner = false } = {}) {
    // owner: إشعارات X ولينكدإن تروح لصاحب الجهاز دائمًا، مهما كانت الصفحة النشطة في الجروبات
    const telegram = owner ? null : activeTelegram;
    if (telegram && telegram.disabled) {
        console.log('[Telegram] الصفحة دي مالهاش تيليجرام، الإشعار ماتبعتش.');
        return false;
    }
    const BOT_TOKEN = (telegram && telegram.botToken) || BOT_TOKEN_DEFAULT;
    const CHAT_ID = (telegram && telegram.chatId) || CHAT_ID_DEFAULT;
    if (!BOT_TOKEN || !CHAT_ID) {
        console.log('[Telegram Alert Skipped]: لم يتم ضبط توكن البوت أو معرف الدردشة في إعدادات العميل.');
        return false;
    }
    // 1. استخدام الخادم السحابي لضمان سرعة الوصول وتخطي حجب التيليجرام في بعض شبكات مصر
    try {
        let relayRes = await fetch('https://agent.raslans.net/api/telegram/relay', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: CHAT_ID, bot_token: BOT_TOKEN, text: text, parse_mode: 'HTML' })
        }).catch(() => null);

        if (!relayRes || !relayRes.ok) {
            relayRes = await fetch('https://socialflow-olive.vercel.app/api/telegram/relay', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ chat_id: CHAT_ID, bot_token: BOT_TOKEN, text: text, parse_mode: 'HTML' })
            }).catch(() => null);
        }

        if (relayRes && relayRes.ok) {
            const relayData = await relayRes.json();
            if (relayData.success) return true;
        }
    } catch (e) {
        // إذا كان هناك أي مشكلة في الاتصال بالخادم، نجرب الإرسال المباشر
    }

    // 2. المحاولة المباشرة كبديل
    try {
        await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: CHAT_ID, text: text, parse_mode: 'HTML' })
        });
        return true;
    } catch (e) {
        console.error('Telegram direct error:', e.message);
    }
    return false;
}


// دالة توليد الخطاف التسويقي المشوق بالذكاء الاصطناعي عبر Groq (openai/gpt-oss-120b)
async function generateViralHookWithGroq(postCaption) {
    if (!postCaption || postCaption.trim().length < 10) {
        return 'ارتقِ بنشاطك التجاري وزود مبيعاتك بخطوات تسويقية مدروسة 🚀';
    }

    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            console.log('🤖 جاري توليد خطاف تسويقي مشوق عبر ذكاء Groq (openai/gpt-oss-120b)...');
            const systemPrompt = `أنت خبير تسويق رقمي وكتابة إعلانية (Copywriting) متخصص في كتابة منشورات مجموعات فيسبوك في مصر والعالم العربي.
المهمة: اقرأ كابشن المنشور التالي، واستخرج "خطاف تسويقي مشوق" (Viral Marketing Hook) ليتم وضعه كعنوان للمنشور عند مشاركته في جروبات فيسبوك.

الشروط الإلزامية:
1. الجملة يجب أن تكون سؤالاً ذكياً ومثيراً للاهتمام أو جملة مشوقة تجذب انتباه أصحاب الأعمال والتجار وتدفعهم للتفاعل وفتح المنشور الأصلي.
2. لا تضع أي روابط (لا روابط صفحات ولا مواقع ولا أرقام هواتف نهائياً).
3. لا تضع هاشتاجات.
4. استخدم نبرة تسويقية احترافية وجذابة باللهجة المصرية أو الفصحى المبسطة مع إيموجي تسويقي مميز.
5. أخرج فقط نص الخطاف التسويقي في سطر أو سطرين بدون أي مقدمات أو شروحات.`;

            const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${GROQ_API_KEY}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    model: 'openai/gpt-oss-120b',
                    messages: [
                        { role: 'system', content: systemPrompt },
                        { role: 'user', content: postCaption }
                    ],
                    temperature: 0.7,
                    max_tokens: 450,
                    reasoning_effort: 'low'
                })
            });

            const data = await res.json();
            if (!res.ok || data.error) {
                const msg = data.error?.message || 'Unknown error';
                if ((res.status === 429 || data.error?.code === 'rate_limit_exceeded') && attempt === 0) {
                    const secMatch = msg.match(/try again in ([\d.]+)s/i);
                    const waitMs = Math.min(10000, Math.max(2500, Math.ceil((secMatch ? Number(secMatch[1]) : 5) * 1000) + 500));
                    await new Promise(r => setTimeout(r, waitMs));
                    continue;
                }
                console.warn(`⚠️ [Groq Hook Error ${data.error?.code || res.status}]: ${msg}`);
            }
            let generated = data.choices?.[0]?.message?.content?.trim();
            if (generated && generated.length > 10) {
                generated = generated.replace(/https?:\/\/\S+/g, '').replace(/#\S+/g, '').replace(/[\\*\\_]/g, '').trim();
                console.log(`✨ تم توليد الخطاف التسويقي بنجاح بواسطة Groq:\n"${generated}"`);
                return generated;
            }
        } catch (err) {
            console.warn('⚠️ تعذر استدعاء Groq، سيتم استخدام بديل ذكي:', err.message);
        }
    }

    const firstLine = (postCaption || '').split('\n').map(l => l.trim()).filter(Boolean)[0] || '';
    return firstLine.replace(/https?:\/\/\S+/g, '').replace(/#\S+/g, '').trim() || `${activePage.name} 🚀`;
}

// كابشن + هاشتاجات للمشاركة في الجروبات: بيفهم موضوع البوست من الكابشن، ونشاط الصفحة من تحليل الموقع (الرد التلقائي)
async function generateGroupCaption(postCaption, profile) {
    const caption = String(postCaption || '').trim();
    const prof = profile || {};
    const services = (prof.services || []).map((x, i) => `${i + 1}. ${x.name}${x.details ? ' — ' + x.details : ''}`).join('\n');
    const businessBlock = prof.hasSiteAnalysis
        ? `اسم النشاط: ${prof.projectName || prof.pageName || ''}
مجال النشاط: ${prof.niche || ''}
الخدمات/المنتجات (من تحليل الموقع):
${services || '-'}
${prof.customPrompt ? 'ملاحظات عن النشاط:\n' + prof.customPrompt : ''}`
        : `اسم الصفحة: ${prof.pageName || ''}
(مفيش تحليل موقع للصفحة دي: افهم النشاط من الكابشن واسم الصفحة بس)`;

    if (caption.length >= 10) {
        for (let attempt = 0; attempt < 2; attempt++) {
            try {
                console.log('🤖 جاري كتابة كابشن وهاشتاجات للجروبات من تحليل الموقع وكابشن البوست...');
                const systemPrompt = `أنت كاتب محتوى سوشيال ميديا مصري محترف. هتكتب الكلام اللي هيتحط فوق مشاركة بوست في جروبات فيسبوك.

معلومات النشاط:
${businessBlock}

المطلوب:
1. اقرأ كابشن البوست وحدد موضوعه (أنهي منتج أو خدمة أو عرض بيتكلم عنه).
2. اربط الموضوع ده بنشاط الصفحة وخدماتها من المعلومات اللي فوق، ومتخترعش خدمات أو أسعار أو عروض مش مذكورة.
3. اكتب كابشن قصير وجذاب (من سطرين لـ 4 سطور) بلهجة مصرية طبيعية، مناسب لجمهور النشاط ده بالذات، وفيه إيموجي مناسب.
4. بعده سطر فاضي، وبعدين من 4 لـ 7 هاشتاجات عربي وإنجليزي مناسبة لموضوع البوست والنشاط، في سطر واحد.
5. ممنوع أي روابط أو أرقام تليفونات.
6. اكتب الكابشن والهاشتاجات بس، من غير أي مقدمة أو شرح.`;
                const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
                    method: 'POST',
                    headers: { 'Authorization': `Bearer ${GROQ_API_KEY}`, 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        model: 'openai/gpt-oss-120b',
                        messages: [{ role: 'system', content: systemPrompt }, { role: 'user', content: 'كابشن البوست:\n' + caption }],
                        temperature: 0.7,
                        max_tokens: 900,
                        reasoning_effort: 'low'
                    })
                });
                const data = await res.json();
                if (!res.ok || data.error) {
                    const msg = data.error?.message || 'Unknown error';
                    if ((res.status === 429 || data.error?.code === 'rate_limit_exceeded') && attempt === 0) {
                        const secMatch = msg.match(/try again in ([\d.]+)s/i);
                        await new Promise(r => setTimeout(r, Math.min(10000, Math.max(2500, Math.ceil((secMatch ? Number(secMatch[1]) : 5) * 1000) + 500))));
                        continue;
                    }
                    console.warn(`⚠️ [Groq Caption Error ${data.error?.code || res.status}]: ${msg}`);
                }
                let out = data.choices?.[0]?.message?.content?.trim();
                if (out && out.length > 10) {
                    out = out.replace(/https?:\/\/\S+/g, '').replace(/\*\*/g, '').replace(/\n{3,}/g, '\n\n').trim();
                    console.log(`✨ الكابشن اللي هيتنشر في الجروبات:\n"${out}"`);
                    return out;
                }
            } catch (err) {
                console.warn('⚠️ تعذر كتابة الكابشن بالذكاء الاصطناعي:', err.message);
            }
        }
    }
    // لو الذكاء الاصطناعي فشل: كلام البوست نفسه
    return caption || `${prof.pageName || activePage.name} 🚀`;
}

// دالة التأكد من تفعيل الملف الشخصي للصفحة التجارية النشطة
// التبديل لهوية الصفحة، مع التأكد إن التبديل حصل فعلاً (لو فشل منكملش عشان مانشرش باسم صفحة تانية)
async function ensurePageProfileActive(page) {
    const findSwitchPrompt = () => page.evaluate(() => {
        const btns = Array.from(document.querySelectorAll('div[role="button"]'));
        const b = btns.find(x => {
            const aria = (x.getAttribute('aria-label') || '').trim();
            const txt = (x.innerText || '').trim();
            return /^تبديل إلى صفحة/.test(aria) || /^Switch to/.test(aria) || txt === 'تبديل الآن' || aria === 'تبديل الآن' || txt === 'تبديل' || txt === 'Switch now' || txt === 'Switch';
        });
        if (!b) return false;
        b.setAttribute('data-sf-switch', '1');
        return true;
    });

    for (let attempt = 1; attempt <= 3; attempt++) {
        try {
            await page.goto(activePage.url, { waitUntil: 'domcontentloaded', timeout: 35000 });
            await page.waitForSelector('div[role="article"], div[role="feed"]', { timeout: 6000 }).catch(() => {});
            await new Promise(r => setTimeout(r, 1500));
            if (!(await findSwitchPrompt())) {
                if (attempt > 1) console.log(`✅ تم التبديل بنجاح لهوية صفحة ${activePage.name}!`);
                page._sfJustLanded = true; // إحنا على الصفحة بالفعل: البحث عن البوست مش محتاج يفتحها تاني
                return true; // مفيش زرار تبديل = إحنا بالفعل بنتصرف كالصفحة
            }
            console.log(`🔄 جاري التبديل لهوية الصفحة التجارية (${activePage.name})... محاولة ${attempt}`);
            await page.evaluate(() => { const b = document.querySelector('[data-sf-switch="1"]'); if (b) b.click(); });
            // مستني نافذة "تبديل الملفات الشخصية" وندوس تبديل جواها
            for (let w = 0; w < 8; w++) {
                await new Promise(r => setTimeout(r, 700));
                const done = await page.evaluate(() => {
                    const dlg = Array.from(document.querySelectorAll('div[role="dialog"]')).find(d => /تبديل الملفات الشخصية|Switch profiles|بدِّل إلى|بدّل إلى|Switch to/.test(d.innerText || ''));
                    if (!dlg) return false;
                    const btn = Array.from(dlg.querySelectorAll('div[role="button"]')).find(x => ['تبديل', 'Switch'].includes(((x.getAttribute('aria-label') || x.innerText) || '').trim()));
                    if (!btn) return false;
                    btn.click();
                    return true;
                });
                if (done) break;
            }
            await new Promise(r => setTimeout(r, 6000));
        } catch (e) {
            console.warn('Profile switch note:', e.message);
        }
    }
    console.warn(`⚠️ تعذر التبديل لهوية صفحة ${activePage.name}.`);
    return false;
}

// تطبيع أسماء المجموعات (إزالة الرموز الخفية وتوحيد المسافات) للمقارنة الدقيقة بدون خلط بين الأسماء المتشابهة
function normalizeGroupName(name) {
    return String(name || '')
        .replace(/[\u200B-\u200D\uFEFF\u200E\u200F\u202A-\u202E]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

// تنظيف استعلام البحث داخل نافذة اختيار المجموعة في فيسبوك (حذف الرموز التعبيرية والمحارف التالفة)
function buildSearchQueryForGroup(name) {
    const clean = normalizeGroupName(name)
        .replace(/\uFFFD/g, '')
        .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
        .replace(/\s+/g, ' ')
        .trim();
    const parts = clean.split('|')[0].trim();
    return (parts.length >= 4 ? parts : clean).slice(0, 35).trim();
}

// خلط عشوائي ذكي (Fisher-Yates Shuffle) لتنويع المجموعات في كل تشغيل
function shuffleArray(arr) {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
}

// تحميل حالة التدوير المستمرة (مع التهيئة الأولية من share_history.json لضمان عدم تكرار المجموعات السابقة فوراً)
function loadRotationState() {
    const ROTATION_STATE_PATH = rotationStatePath();
    const HISTORY_PATH = historyPath();
    if (fs.existsSync(ROTATION_STATE_PATH)) {
        try {
            const parsed = JSON.parse(fs.readFileSync(ROTATION_STATE_PATH, 'utf8'));
            return {
                cycleNumber: Number(parsed.cycleNumber) || 1,
                usedInCurrentCycle: Array.isArray(parsed.usedInCurrentCycle) ? parsed.usedInCurrentCycle : [],
                lastBatchGroups: Array.isArray(parsed.lastBatchGroups) ? parsed.lastBatchGroups : [],
                lastSharedAtByGroup: parsed.lastSharedAtByGroup && typeof parsed.lastSharedAtByGroup === 'object' ? parsed.lastSharedAtByGroup : {},
                discoveredGroups: Array.isArray(parsed.discoveredGroups) ? parsed.discoveredGroups : []
            };
        } catch (e) {}
    }

    const state = {
        cycleNumber: 1,
        usedInCurrentCycle: [],
        lastBatchGroups: [],
        lastSharedAtByGroup: {},
        discoveredGroups: []
    };

    if (fs.existsSync(HISTORY_PATH)) {
        try {
            const history = JSON.parse(fs.readFileSync(HISTORY_PATH, 'utf8'));
            const seen = new Set();
            if (Array.isArray(history)) {
                history.forEach((batch, bIdx) => {
                    const batchDate = batch.date || new Date().toISOString();
                    if (!Array.isArray(batch.groups)) return;
                    for (const g of batch.groups) {
                        const norm = normalizeGroupName(g.name);
                        if (!norm || norm.length < 2) continue;
                        if (!state.lastSharedAtByGroup[norm]) {
                            state.lastSharedAtByGroup[norm] = batchDate;
                        }
                        if (!seen.has(norm)) {
                            seen.add(norm);
                            state.usedInCurrentCycle.push(norm);
                        }
                        if (bIdx < 2 && !state.lastBatchGroups.includes(norm)) {
                            state.lastBatchGroups.push(norm);
                        }
                    }
                });
            }
        } catch (e) {}
    }

    return state;
}

function saveRotationState(state) {
    try {
        fs.writeFileSync(rotationStatePath(), JSON.stringify(state, null, 2), 'utf8');
    } catch (e) {
        console.warn('⚠️ تعذر حفظ حالة التدوير:', e.message);
    }
}

// بناء قائمة مستهدفة متنوعة بدون أي تكرار: تغطي جميع المجموعات قبل أن تبدأ دورة جديدة
function buildDiverseTargetQueue(discoveredGroups, rotationState, desiredBufferCount) {
    const usedSet = new Set((rotationState.usedInCurrentCycle || []).map(normalizeGroupName));
    const lastBatchSet = new Set((rotationState.lastBatchGroups || []).map(normalizeGroupName));
    const lastSharedAt = rotationState.lastSharedAtByGroup || {};

    const unusedAll = discoveredGroups.filter(g => !usedSet.has(g.normalizedName));
    const unusedNonRecent = shuffleArray(unusedAll.filter(g => !lastBatchSet.has(g.normalizedName)));
    const unusedRecentFallback = shuffleArray(unusedAll.filter(g => lastBatchSet.has(g.normalizedName)));
    const unusedInCycle = [...unusedNonRecent, ...unusedRecentFallback];
    let queue = unusedInCycle.map(g => ({ ...g, isNewCycle: false }));
    let wrappedToNewCycle = false;

    if (queue.length < desiredBufferCount) {
        wrappedToNewCycle = true;
        const alreadyQueued = new Set(queue.map(g => g.normalizedName));
        const remainingPool = discoveredGroups.filter(g => !alreadyQueued.has(g.normalizedName));

        // عند بدء دورة جديدة: نستبعد آخر دفعة نُشر فيها ونرتب الأقدم نشراً أولاً مع تنويع عشوائي داخل الفئات المتقاربة
        const nonRecent = remainingPool.filter(g => !lastBatchSet.has(g.normalizedName));
        const sortByOldest = (arr) => shuffleArray(arr).sort((a, b) => {
            const ta = lastSharedAt[a.normalizedName] ? new Date(lastSharedAt[a.normalizedName]).getTime() : 0;
            const tb = lastSharedAt[b.normalizedName] ? new Date(lastSharedAt[b.normalizedName]).getTime() : 0;
            return ta - tb;
        });

        queue = [...queue, ...sortByOldest(nonRecent).map(g => ({ ...g, isNewCycle: true }))];
        if (queue.length < desiredBufferCount) {
            const recentFallback = remainingPool.filter(g => lastBatchSet.has(g.normalizedName));
            queue = [...queue, ...sortByOldest(recentFallback).map(g => ({ ...g, isNewCycle: true }))];
        }
    }

    return {
        queue,
        unusedRemainingBeforeRun: unusedInCycle.length,
        wrappedToNewCycle
    };
}

// بناء خريطة روابط المجموعات المعروفة بالاسم المطابق بدقة فقط (بدون أي ربط عشوائي)
function buildKnownGroupUrlMap() {
    const map = new Map();
    for (const filePath of [CUSTOM_GROUPS_PATH, CLEAN_GROUPS_PATH]) {
        if (!fs.existsSync(filePath)) continue;
        try {
            const list = JSON.parse(fs.readFileSync(filePath, 'utf8'));
            if (!Array.isArray(list)) continue;
            for (const g of list) {
                const norm = normalizeGroupName(g.name);
                if (norm && g.url && g.url.includes('/groups/') && !g.url.includes('/search/') && !/^مجموعة \d+/.test(norm)) {
                    map.set(norm, g.url);
                }
            }
        } catch (e) {}
    }
    return map;
}

// الانتقال النظيف إلى صفحة Raslans Marketing وإيجاد زر المشاركة للمنشور المستهدف (يدعم العربية والإنجليزية وعداد المشاركات)
async function findAndClickPostShareButton(page, targetPostUrl, postText) {
    const targetPageUrl = activePage.url;
    if (page._sfJustLanded) {
        page._sfJustLanded = false;
        page._sfLandedUrl = page.url().split('#')[0];
    } else if (!page._sfLandedUrl || !page.url().startsWith(page._sfLandedUrl)) {
        await page.goto(targetPageUrl, { waitUntil: 'domcontentloaded', timeout: 35000 });
        await page.waitForSelector('div[role="article"], div[role="feed"]', { timeout: 6000 }).catch(() => {});
        await new Promise(r => setTimeout(r, 1500));
        page._sfLandedUrl = page.url().split('#')[0];
    } else {
        await page.reload({ waitUntil: 'domcontentloaded', timeout: 25000 }).catch(() => {});
        await new Promise(r => setTimeout(r, 3000));
    }

    await page.keyboard.press('Escape');
    await new Promise(r => setTimeout(r, 400));
    await page.evaluate(() => {
        const dialogs = Array.from(document.querySelectorAll('div[role="dialog"]'));
        for (const d of dialogs) {
            const closeBtn = d.querySelector('div[aria-label="إغلاق"], div[aria-label="Close"]');
            if (closeBtn) closeBtn.click();
        }
        window.scrollTo(0, 0);
    });
    await new Promise(r => setTimeout(r, 900));

    const scrollTargets = [0, 450, 950, 1550, 2200];
    let shareCoords = null;

    for (const y of scrollTargets) {
        if (y > 0) {
            await page.evaluate((posY) => window.scrollTo(0, posY), y);
            await new Promise(r => setTimeout(r, 1200));
        }

        const scrolledIntoView = await page.evaluate((targetUrl, postText, pageName, videoIds) => {
            const articles = Array.from(document.querySelectorAll('div[role="feed"] > div, div[role="article"]'));
            let postIdentifier = null;
            const match = (targetUrl || '').match(/posts\/([a-zA-Z0-9]+)/);
            if (match) postIdentifier = match[1];

            let matchedArt = null;

            // الفيديو يظهر كريل: نطابق رقمه أو رقم بوسته
            if (videoIds) {
                matchedArt = articles.find(art => Array.from(art.querySelectorAll('a')).some(a => videoIds.some(id => (a.href || '').includes(id)))) || null;
            }

            if (!matchedArt && postIdentifier) {
                matchedArt = articles.find(art => {
                    const links = Array.from(art.querySelectorAll('a')).map(a => a.href || '');
                    return links.some(l => l.includes(postIdentifier));
                });
            }

            if (!matchedArt && postText && postText.length >= 8) {
                const cleanWords = postText.replace(/[^\u0621-\u064A\w\s]/g, ' ').split(/\s+/).filter(w => w.length >= 4).slice(0, 3);
                matchedArt = articles.find(art => {
                    const t = (art.innerText || '').trim();
                    return cleanWords.length > 0 && cleanWords.every(word => t.includes(word));
                });
            }

            // لا نشارك بوستًا «شبيهًا» بدل الفيديو
            if (!matchedArt && !videoIds && (targetUrl || postText)) {
                matchedArt = articles.find(art => {
                    const t = (art.innerText || '').trim();
                    return t.includes(pageName) && (t.includes('س') || t.includes('د') || t.includes('SocialBot'));
                });
            }

            // قراءة الجروبات بس (من غير بوست معيّن): أي بوست على الصفحة فيه زرار مشاركة
            if (!matchedArt && !targetUrl && !postText) {
                matchedArt = articles.find(art => Array.from(art.querySelectorAll('div[role="button"]')).some(b => {
                    const a = (b.getAttribute('aria-label') || '').toLowerCase();
                    const t = (b.innerText || '').trim();
                    if (a.includes('who shared') || a.includes('عرض المشاركات') || a.includes('أشخاص') || /الجمهور|audience|تتم المشاركة حاليًا/.test(a)) return false;
                    return t === 'مشاركة' || t === 'Share' || a.includes('شارك') || a.includes('مشاركة') || a.includes('share');
                }));
            }

            if (!matchedArt) return false;

            const btns = Array.from(matchedArt.querySelectorAll('div[role="button"]'));
            const isAudience = (b) => /الجمهور|audience|تتم المشاركة حاليًا|privacy/i.test(b.getAttribute('aria-label') || '');
            // زرار المشاركة الحقيقي أولاً ("مشاركة منشور ..." / "أرسل هذا ...")، ومن غير زرار الجمهور
            const shareBtn = btns.find(b => /^(مشاركة منشور|أرسل هذا|Send this|Share post|Share$)/i.test((b.getAttribute('aria-label') || '').trim())) || btns.filter(b => !isAudience(b)).find(b => {
                const aria = (b.getAttribute('aria-label') || '').trim();
                const ariaLower = aria.toLowerCase();
                const txt = (b.innerText || '').trim();
                if (ariaLower.includes('who shared') || ariaLower.includes('people who shared') || aria.includes('عرض المشاركات')) {
                    return false;
                }
                if (ariaLower.includes('share') && (ariaLower.includes('post') || ariaLower.includes('send') || ariaLower === 'share')) {
                    return true;
                }
                if ((aria.includes('شارك') || aria.includes('مشاركة')) && !aria.includes('أشخاص')) {
                    return true;
                }
                if (txt === 'مشاركة' || txt === 'Share') {
                    return true;
                }
                return false;
            }) || btns.find(b => (b.getAttribute('aria-label') || '').toLowerCase().includes('share'));

            if (shareBtn) {
                shareBtn.scrollIntoView({ block: 'center', behavior: 'instant' });
                shareBtn.setAttribute('data-sf-share-target', '1');
                return true;
            }
            return false;
        }, targetPostUrl, postText, activePage.name, page._sfVideoIds || null);

        if (scrolledIntoView) {
            await new Promise(r => setTimeout(r, 450));
            shareCoords = await page.evaluate(() => {
                const el = document.querySelector('[data-sf-share-target="1"]');
                if (!el) return null;
                el.removeAttribute('data-sf-share-target');
                const r = el.getBoundingClientRect();
                if (r.width > 0 && r.height > 0) {
                    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
                }
                return null;
            });
            if (shareCoords) break;
        }
    }

    if (!shareCoords) return false;
    await page.mouse.click(shareCoords.x, shareCoords.y);
    return true;
}

// فتح نافذة "مشاركة في مجموعة" من قائمة المشاركة
async function openGroupPickerFromShareMenu(page) {
    let groupFound = false;
    for (let w = 0; w < 8; w++) {
        await new Promise(r => setTimeout(r, 800));
        groupFound = await page.evaluate(() => {
            const dialogs = Array.from(document.querySelectorAll('div[role="dialog"], div[role="menu"]'));
            for (const d of dialogs) {
                const spans = Array.from(d.querySelectorAll('span, div'));
                const target = spans.find(s => {
                    const t = (s.innerText || '').trim();
                    return (t === 'مجموعة' || t === 'Group' || t === 'مشاركة في مجموعة' || t === 'Share to a group') && s.children.length === 0;
                });
                if (target) {
                    const btn = target.closest('div[role="button"]') || target.parentElement;
                    btn.scrollIntoView({ block: 'center', behavior: 'instant' });
                    btn.setAttribute('data-sf-group-btn', '1');
                    return true;
                }
            }
            return false;
        });
        if (groupFound) break;
    }

    if (!groupFound) return false;
    await new Promise(r => setTimeout(r, 300));
    const groupCoords = await page.evaluate(() => {
        const btn = document.querySelector('[data-sf-group-btn="1"]');
        if (!btn) return null;
        const r = btn.getBoundingClientRect();
        const vw = window.innerWidth, vh = window.innerHeight;
        const visible = r.width > 0 && r.height > 0 && r.left >= 0 && r.right <= vw && r.top >= 0 && r.bottom <= vh;
        if (visible) { btn.removeAttribute('data-sf-group-btn'); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }
        // الخيار في آخر شريط خيارات المشاركة وبرة الشاشة: ندوس عليه مباشرة
        btn.removeAttribute('data-sf-group-btn');
        btn.click();
        return { direct: true };
    });
    if (!groupCoords) return false;

    if (!groupCoords.direct) await page.mouse.click(groupCoords.x, groupCoords.y);
    await new Promise(r => setTimeout(r, 2500));

    // انتظار فتح نافذة اختيار المجموعة وتحميل عناصر المجموعات فعلياً
    for (let w = 0; w < 12; w++) {
        const pickerReady = await page.evaluate(() => {
            const cleanText = (v) => String(v || '').replace(/[\u200B-\u200D\uFEFF\u200E\u200F\u202A-\u202E]/g, '').replace(/\s+/g, ' ').trim();
            const dialogs = Array.from(document.querySelectorAll('div[role="dialog"]'));
            const picker = dialogs.find(d => {
                const t = cleanText(d.innerText);
                return t.includes('مشاركة في مجموعة') || t.includes('كل المجموعات') || t.includes('Share to a group') || t.includes('All groups');
            });
            if (!picker) return false;
            const hasSearch = Boolean(picker.querySelector('input[placeholder*="بحث"], input[placeholder*="Search"]'));
            const hasBadge = Array.from(picker.querySelectorAll('span, div')).some(el => {
                const t = cleanText(el.innerText);
                return (t.includes('مجموعة عامة') || t.includes('مجموعة خاصة') || t.includes('Public group') || t.includes('Private group')) && el.children.length === 0;
            });
            return hasSearch && hasBadge;
        });
        if (pickerReady) return true;
        await new Promise(r => setTimeout(r, 800));
    }
    return false;
}

// اكتشاف كل المجموعات المتاحة فعلياً في نافذة اختيار المجموعة بالتمرير التدريجي الكامل
async function discoverLivePickerGroups(page) {
    const discovered = [];
    const seen = new Set();
    let prevScrollTop = -1;
    let unchangedCount = 0;

    for (let step = 0; step < 120; step++) {
        const res = await page.evaluate(() => {
            const cleanLines = (t) => String(t || '').replace(/[\u200B-\u200D\uFEFF\u200E\u200F\u202A-\u202E]/g, '').split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
            const dialogs = Array.from(document.querySelectorAll('div[role="dialog"]'));
            const picker = dialogs.find(d => {
                const t = d.innerText || '';
                return t.includes('مشاركة في مجموعة') || t.includes('كل المجموعات') || t.includes('Share to a group') || t.includes('All groups');
            });
            if (!picker) return { found: false };

            const badges = Array.from(picker.querySelectorAll('span, div')).filter(el => {
                const t = String(el.innerText || '').replace(/[\u200B-\u200D\uFEFF\u200E\u200F\u202A-\u202E]/g, '').replace(/\s+/g, ' ').trim();
                return (t.includes('مجموعة عامة') || t.includes('مجموعة خاصة') || t.includes('Public group') || t.includes('Private group')) && el.children.length === 0;
            });

            const rows = [];
            for (const badge of badges) {
                let container = badge.parentElement;
                while (container && container !== picker) {
                    const lines = cleanLines(container.innerText);
                    if (lines.length >= 2 && !lines.includes('كل المجموعات') && !lines.includes('بحث عن مجموعات') && !lines.includes('All groups')) {
                        const rect = container.getBoundingClientRect();
                        if (rect.height > 30 && rect.height < 140 && rect.width > 200) {
                            rows.push({ name: lines[0], badge: lines[1] });
                            break;
                        }
                    }
                    container = container.parentElement;
                }
            }

            const scrollables = Array.from(picker.querySelectorAll('*')).filter(el => {
                const s = window.getComputedStyle(el);
                return (s.overflowY === 'auto' || s.overflowY === 'scroll') && el.scrollHeight > el.clientHeight;
            });
            let scInfo = null;
            if (scrollables.length > 0) {
                const sc = scrollables[0];
                scInfo = { scrollTop: sc.scrollTop, scrollHeight: sc.scrollHeight };
                sc.scrollTop += 400;
            }
            return { found: true, rows, scInfo };
        });

        if (!res.found) break;
        for (const r of res.rows) {
            const norm = normalizeGroupName(r.name);
            if (norm && !seen.has(norm)) {
                seen.add(norm);
                discovered.push({ name: r.name, normalizedName: norm, badge: r.badge });
            }
        }
        await new Promise(r => setTimeout(r, 350));
        if (discovered.length === 0 && step < 10) {
            continue;
        }
        if (!res.scInfo || res.scInfo.scrollTop === prevScrollTop) {
            unchangedCount++;
            if (unchangedCount >= 3) break;
        } else {
            unchangedCount = 0;
        }
        prevScrollTop = res.scInfo ? res.scInfo.scrollTop : -1;
    }

    // إعادة التمرير لأعلى القائمة بعد المسح
    await page.evaluate(() => {
        const dialogs = Array.from(document.querySelectorAll('div[role="dialog"]'));
        const picker = dialogs.find(d => {
            const t = d.innerText || '';
            return t.includes('مشاركة في مجموعة') || t.includes('كل المجموعات') || t.includes('Share to a group') || t.includes('All groups');
        });
        if (!picker) return;
        const scrollables = Array.from(picker.querySelectorAll('*')).filter(el => {
            const s = window.getComputedStyle(el);
            return (s.overflowY === 'auto' || s.overflowY === 'scroll') && el.scrollHeight > el.clientHeight;
        });
        if (scrollables[0]) scrollables[0].scrollTop = 0;
    });
    await new Promise(r => setTimeout(r, 500));

    return discovered;
}

// البحث عن مجموعة محددة بالاسم المطابق تماماً داخل نافذة المجموعات واختيارها (بدون أي رجوع لمجموعات مكررة)
async function findAndClickSpecificGroupInPicker(page, targetNormalizedName, targetRawName) {
    const findVisibleRow = async () => {
        return await page.evaluate((targetNorm) => {
            const norm = (t) => String(t || '').replace(/[\u200B-\u200D\uFEFF\u200E\u200F\u202A-\u202E]/g, '').replace(/\s+/g, ' ').trim();
            const dialogs = Array.from(document.querySelectorAll('div[role="dialog"]'));
            const picker = dialogs.find(d => {
                const t = d.innerText || '';
                return t.includes('مشاركة في مجموعة') || t.includes('كل المجموعات') || t.includes('Share to a group') || t.includes('All groups');
            });
            if (!picker) return null;

            const badges = Array.from(picker.querySelectorAll('span, div')).filter(el => {
                const t = String(el.innerText || '').replace(/[\u200B-\u200D\uFEFF\u200E\u200F\u202A-\u202E]/g, '').replace(/\s+/g, ' ').trim();
                return (t.includes('مجموعة عامة') || t.includes('مجموعة خاصة') || t.includes('Public group') || t.includes('Private group')) && el.children.length === 0;
            });

            for (const badge of badges) {
                let container = badge.parentElement;
                while (container && container !== picker) {
                    const lines = String(container.innerText || '')
                        .replace(/[\u200B-\u200D\uFEFF\u200E\u200F\u202A-\u202E]/g, '')
                        .split('\n')
                        .map(l => l.replace(/\s+/g, ' ').trim())
                        .filter(Boolean);
                    if (lines.length >= 2 && !lines.includes('كل المجموعات') && !lines.includes('بحث عن مجموعات')) {
                        const rect = container.getBoundingClientRect();
                        if (rect.height > 30 && rect.height < 140 && rect.width > 200) {
                            if (norm(lines[0]) === targetNorm) {
                                container.scrollIntoView({ block: 'center', behavior: 'instant' });
                                const r = container.getBoundingClientRect();
                                return { found: true, name: lines[0], x: r.left + r.width / 2, y: r.top + r.height / 2 };
                            }
                            break;
                        }
                    }
                    container = container.parentElement;
                }
            }
            return null;
        }, targetNormalizedName);
    };

    // 1. فحص القائمة الحالية مباشرة أولاً
    let hit = await findVisibleRow();
    if (hit) return hit;

    // 2. استخدام مربع البحث باسم المجموعة الدقيق
    const searchInput = await page.$('input[placeholder*="بحث عن مجموعات"], input[placeholder*="Search for groups"]');
    const query = buildSearchQueryForGroup(targetRawName);
    if (searchInput && query.length >= 2) {
        await searchInput.click();
        await page.keyboard.down('Control');
        await page.keyboard.press('KeyA');
        await page.keyboard.up('Control');
        await page.keyboard.press('Backspace');
        await page.keyboard.type(query, { delay: 25 });
        await new Promise(r => setTimeout(r, 1800));

        hit = await findVisibleRow();
        if (hit) return hit;

        // مسح البحث للرجوع للقائمة الكاملة قبل التمرير التدريجي
        await searchInput.click();
        await page.keyboard.down('Control');
        await page.keyboard.press('KeyA');
        await page.keyboard.up('Control');
        await page.keyboard.press('Backspace');
        await new Promise(r => setTimeout(r, 1200));
    }

    // 3. مسح تدريجي من أعلى القائمة لأسفلها لإيجاد المجموعة بالضبط
    await page.evaluate(() => {
        const dialogs = Array.from(document.querySelectorAll('div[role="dialog"]'));
        const picker = dialogs.find(d => {
            const t = d.innerText || '';
            return t.includes('مشاركة في مجموعة') || t.includes('كل المجموعات') || t.includes('Share to a group') || t.includes('All groups');
        });
        if (!picker) return;
        const scrollables = Array.from(picker.querySelectorAll('*')).filter(el => {
            const s = window.getComputedStyle(el);
            return (s.overflowY === 'auto' || s.overflowY === 'scroll') && el.scrollHeight > el.clientHeight;
        });
        if (scrollables[0]) scrollables[0].scrollTop = 0;
    });
    await new Promise(r => setTimeout(r, 400));

    let prevScrollTop = -1;
    let unchanged = 0;
    for (let step = 0; step < 120; step++) {
        hit = await findVisibleRow();
        if (hit) return hit;

        const scState = await page.evaluate(() => {
            const dialogs = Array.from(document.querySelectorAll('div[role="dialog"]'));
            const picker = dialogs.find(d => {
                const t = d.innerText || '';
                return t.includes('مشاركة في مجموعة') || t.includes('كل المجموعات') || t.includes('Share to a group') || t.includes('All groups');
            });
            if (!picker) return null;
            const scrollables = Array.from(picker.querySelectorAll('*')).filter(el => {
                const s = window.getComputedStyle(el);
                return (s.overflowY === 'auto' || s.overflowY === 'scroll') && el.scrollHeight > el.clientHeight;
            });
            if (!scrollables[0]) return null;
            const before = scrollables[0].scrollTop;
            scrollables[0].scrollTop += 400;
            return { scrollTop: before };
        });

        await new Promise(r => setTimeout(r, 500));
        if (!scState || scState.scrollTop === prevScrollTop) {
            unchanged++;
            if (unchanged >= 3) break;
        } else {
            unchanged = 0;
        }
        prevScrollTop = scState ? scState.scrollTop : -1;
    }

    return null;
}

async function shareToGroups(post) {
    const isDryRun = Boolean(post.dryRun);
    console.log(`\n======================================================`);
    activePage = normalizePageCfg(post.pageCfg);
    activeTelegram = (post.pageCfg && post.pageCfg.telegram) || null;
    const reportedShareIds = new Set();
    console.log(`🚀 بدء المشاركة الرسمية في المجموعات باسم (${activePage.name})${isDryRun ? ' [وضع اختبار غير منشور]' : ''}...`);
    console.log(`📌 رابط المنشور الأصلي: ${post.url}`);
    console.log(`======================================================\n`);

    const rotationState = loadRotationState();
    const knownGroupUrlMap = buildKnownGroupUrlMap();

    // تحديد هدف عدد المشاركات عشوائياً بين 10 إلى 15 مشاركة ناجحة ومؤكدة (متفاوت وليس ثابتاً)
    const TARGET_SUCCESS_COUNT = post.targetCount || groupsPerPost();

    // 1. 🤖 توليد الخطاف التسويقي الذكي بالذكاء الاصطناعي من كابشن المنشور
    const headline = post.exactText
        ? String(post.content || post.hook || "")
        : await generateGroupCaption(post.content || post.hook, post.businessProfile || { pageName: activePage.name });
    const headlineLabel = post.exactText ? 'كلام البوست زي ما هو' : 'الكابشن المتولد (من تحليل الموقع والبوست)';
    const headlineHtml = String(headline).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

    // 2. 📢 إشعار تيليجرام: "سأبدأ النشر الآن" مع تأكيد هدف المشاركات المتفاوت
    if (!isDryRun) {
        const startMsg = `🚀 <b>بدأت المشاركة في الجروبات</b>\n\n` +
            `🏢 <b>${activePage.name}</b>\n` +
            `🎯 ${TARGET_SUCCESS_COUNT} جروب · بين كل جروب والتاني من 30 لـ 60 ثانية\n\n` +
            `✍️ <b>الكلام اللي هيتكتب:</b>\n${headlineHtml}`;
        await sendTelegramAlert(startMsg);
    }

    isAbortRequested = false;
    const puppeteer = await getPuppeteer();
    const browser = await puppeteer.launch({
        executablePath: CHROME_PATH,
        userDataDir: SESSION_DIR,
        // معاينة حية: show_browser = true في client_config.json يخلي المتصفح يظهر وهو بينشر
        headless: showBrowserLive() ? false : 'new',
        defaultViewport: null,
        args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-notifications',
            '--window-size=1280,1000'
        ]
    });
    activeBrowser = browser;

    const page = await browser.newPage();
    page._sfVideoIds = post.video ? post.video.ids : null;
    await page.setViewport({ width: 1440, height: 950 });
    await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36 Edg/122.0.0.0');

    // 3. ضمان التصرف كهوية الصفحة التجارية Raslans Marketing
    const switchedOk = await ensurePageProfileActive(page);

    // لو بروفايل البوت مش مسجّل دخول فيسبوك: نوقف فوراً ونبلّغ بدل ما نحاول على الفاضي
    const loggedOut = await page.evaluate(() =>
        Boolean(document.querySelector('input[name="email"], input[name="pass"], form[action*="login"]'))
    ).catch(() => false);
    if (loggedOut) {
        try { await browser.close(); } catch (e) {}
        activeBrowser = null;
        const msg = `⚠️ <b>بوت الجروبات مش مسجّل دخول فيسبوك</b>\n` +
            `البوست ماتشاركش في الجروبات.\n` +
            `شغّل login_bot.bat وادخل بالحساب اللي بيدير صفحة ${activePage.name}، وبعدها البوت هيكمّل لوحده.`;
        console.warn('⚠️ بروفايل البوت مش مسجّل دخول فيسبوك. تم الإيقاف.');
        await sendTelegramAlert(msg);
        return { success: false, count: 0, error: 'NOT_LOGGED_IN' };
    }
    if (!switchedOk) {
        try { await browser.close(); } catch (e) {}
        activeBrowser = null;
        await sendTelegramAlert(`⚠️ <b>ماقدرتش أتحوّل لهوية صفحة ${activePage.name}</b>\nالبوست ماتشاركش في الجروبات عشان مايتنشرش باسم صفحة تانية.\nاتأكد إن حسابك أدمن على الصفحة.`);
        return { success: false, count: 0, error: 'SWITCH_FAILED' };
    }

    let successCount = 0;
    let attemptCount = 0;
    const sharedGroupNames = [];
    const sessionTriedNormalized = new Set();
    const targetPostUrl = post.url;

    let targetQueue = [];
    let queueIndex = 0;
    let maxAttempts = 45;
    let wrappedCycleDuringRun = false;

    try {
        while (successCount < TARGET_SUCCESS_COUNT && attemptCount < maxAttempts) {
            if (isAbortRequested) {
                console.log('\n🛑 [إيقاف فوري] تم استلام أمر إيقاف النشر في المجموعات من المستخدم.');
                break;
            }

            if (targetQueue.length > 0 && queueIndex >= targetQueue.length) {
                console.log('ℹ️ تم استنفاد جميع المجموعات المؤهلة في القائمة لهذه الدفعة.');
                break;
            }

            attemptCount++;
            let currentTarget = targetQueue.length > 0 ? targetQueue[queueIndex] : null;
            if (currentTarget) {
                queueIndex++;
                if (sessionTriedNormalized.has(currentTarget.normalizedName)) {
                    continue;
                }
                sessionTriedNormalized.add(currentTarget.normalizedName);
            }

            console.log(`\n------------------------------------------------------`);
            console.log(`[محاولة ${attemptCount} | نجاح ${successCount}/${TARGET_SUCCESS_COUNT}] ${currentTarget ? 'المجموعة المستهدفة: ' + currentTarget.name : 'جاري فتح قائمة المجموعات المتاحة واكتشافها...'}`);

            try {
                // الخطوة 1: إيجاد المنشور والضغط على زر المشاركة
                const clickedShare = await findAndClickPostShareButton(page, targetPostUrl, post.content || post.hook);
                if (!clickedShare) {
                    console.warn('⚠️ تعذر العثور على زر المشاركة بالمنشور، الانتقال للمحاولة التالية...');
                    await new Promise(r => setTimeout(r, 2500));
                    continue;
                }

                // الخطوة 2: الضغط على خيار "مجموعة" وفتح نافذة اختيار المجموعة
                const pickerOpened = await openGroupPickerFromShareMenu(page);
                if (!pickerOpened) {
                    console.warn('⚠️ تعذر فتح نافذة "مشاركة في مجموعة"، الانتقال للمحاولة التالية...');
                    await page.keyboard.press('Escape');
                    await new Promise(r => setTimeout(r, 2000));
                    continue;
                }

                // في أول محاولة ناجحة لفتح النافذة: اكتشاف كل المجموعات الحية وبناء قائمة التدوير المتنوعة بدون تكرار
                if (targetQueue.length === 0) {
                    let discoveredGroups = await discoverLivePickerGroups(page);
                    console.log(`📋 [Live Discovery] تم اكتشاف ${discoveredGroups.length} مجموعة متاحة للنشر عبر الصفحة.`);

                    // الجروبات اللي اتعلّم عليها من الموقع بس (لو فيه اختيار)
                    const selectedNorm = new Set((post.selectedGroups || []).map(normalizeGroupName).filter(Boolean));
                    if (selectedNorm.size > 0) {
                        const filtered = discoveredGroups.filter(g => selectedNorm.has(g.normalizedName));
                        console.log(`☑️ [Selected Groups] ${filtered.length} من ${selectedNorm.size} جروب مختار موجودين في قائمة الصفحة.`);
                        discoveredGroups = filtered;
                    }
                    if (discoveredGroups.length === 0) {
                        console.warn('⚠️ لم يتم العثور على مجموعات في نافذة الاختيار.');
                        await page.keyboard.press('Escape');
                        break;
                    }
                    rotationState.discoveredGroups = discoveredGroups.map(g => g.name);

                    const built = buildDiverseTargetQueue(discoveredGroups, rotationState, Math.min(discoveredGroups.length, TARGET_SUCCESS_COUNT + 20));
                    targetQueue = built.queue;
                    wrappedCycleDuringRun = built.wrappedToNewCycle;
                    maxAttempts = Math.min(targetQueue.length + 5, 50);

                    console.log(`🛡️ [Smart Diversity Cycle #${rotationState.cycleNumber}] مجموعات غير مستخدمة في الدورة الحالية: ${built.unusedRemainingBeforeRun} | تم تجهيز قائمة متنوعة من ${targetQueue.length} مجموعة بدون تكرار.`);

                    currentTarget = targetQueue[queueIndex++];
                    if (!currentTarget) break;
                    sessionTriedNormalized.add(currentTarget.normalizedName);
                }

                // الخطوة 3: اختيار المجموعة المحددة بدقة داخل النافذة
                const selected = await findAndClickSpecificGroupInPicker(page, currentTarget.normalizedName, currentTarget.name);
                if (!selected || !selected.found) {
                    console.warn(`⚠️ تعذر تحديد المجموعة [${currentTarget.name}] في النافذة، الانتقال للمجموعة التالية...`);
                    await page.keyboard.press('Escape');
                    await new Promise(r => setTimeout(r, 1200));
                    continue;
                }

                console.log(`🎯 تم اختيار المجموعة: [${selected.name}] عند (${Math.round(selected.x)}, ${Math.round(selected.y)})`);
                await page.mouse.click(selected.x, selected.y);
                await new Promise(r => setTimeout(r, 3800));

                // الخطوة 4: كتابة الخطاف التسويقي داخل محرر المنشور
                let compInfo = null;
                for (let wait = 0; wait < 8; wait++) {
                    compInfo = await page.evaluate(() => {
                        const dialogs = Array.from(document.querySelectorAll('div[role="dialog"]'));
                        const comp = dialogs.find(d => {
                            const txt = d.innerText || '';
                            return (txt.includes('إنشاء منشور') || txt.includes('Create post')) && (txt.includes('نشر') || txt.includes('Post'));
                        });
                        if (!comp) return null;

                        const allBoxes = Array.from(comp.querySelectorAll('div[contenteditable="true"], div[role="textbox"]'));
                        let visibleBox = allBoxes.find(b => {
                            const r = b.getBoundingClientRect();
                            return r.width > 50 && r.height >= 12;
                        });

                        let boxCoords = null;
                        if (visibleBox) {
                            const r = visibleBox.getBoundingClientRect();
                            boxCoords = { x: r.left + r.width / 2, y: r.top + r.height / 2, width: r.width, height: r.height };
                        } else {
                            const spans = Array.from(comp.querySelectorAll('span, div'));
                            const ph = spans.find(s => ((s.innerText || '').includes('إنشاء منشور عام') || (s.innerText || '').includes('Create a public post')) && s.children.length === 0);
                            if (ph) {
                                const r = ph.getBoundingClientRect();
                                boxCoords = { x: r.left + r.width / 2, y: r.top + r.height / 2, width: r.width, height: r.height };
                            }
                        }

                        const btns = Array.from(comp.querySelectorAll('div[role="button"], button'));
                        const postBtn = btns.find(b => {
                            const t = (b.innerText || '').trim();
                            return t === 'نشر' || t === 'Post';
                        });
                        let postCoords = null;
                        if (postBtn) {
                            const r = postBtn.getBoundingClientRect();
                            postCoords = {
                                x: r.left + r.width / 2,
                                y: r.top + r.height / 2,
                                disabled: postBtn.getAttribute('aria-disabled') === 'true'
                            };
                        }

                        return { boxCoords, postCoords };
                    });

                    if (compInfo && compInfo.boxCoords && compInfo.postCoords) break;
                    await new Promise(r => setTimeout(r, 800));
                }

                if (!compInfo || !compInfo.boxCoords) {
                    console.warn(`⚠️ تعذر العثور على نافذة محرر المنشور للمجموعة [${selected.name}]، إغلاق المحاولة...`);
                    await page.keyboard.press('Escape');
                    await new Promise(r => setTimeout(r, 1500));
                    continue;
                }

                console.log(`✍️ جاري كتابة الخطاف التسويقي: "${headline.substring(0, 60)}..."`);
                await page.mouse.click(compInfo.boxCoords.x, compInfo.boxCoords.y);
                await new Promise(r => setTimeout(r, 600));
                await page.keyboard.type(headline, { delay: 20 });
                await new Promise(r => setTimeout(r, 1200));

                if (!isDryRun) {
                    try { await page.screenshot({ path: path.join(__dirname, `debug_composer_${attemptCount}.png`) }); } catch (e) {}
                }

                const freshPostBtn = await page.evaluate(() => {
                    const dialogs = Array.from(document.querySelectorAll('div[role="dialog"]'));
                    for (const d of dialogs) {
                        const btns = Array.from(d.querySelectorAll('div[role="button"], button'));
                        const postBtn = btns.find(b => {
                            const txt = (b.innerText || '').trim();
                            return txt === 'نشر' || txt === 'Post';
                        });
                        if (postBtn) {
                            const r = postBtn.getBoundingClientRect();
                            return { x: r.left + r.width / 2, y: r.top + r.height / 2, disabled: postBtn.getAttribute('aria-disabled') === 'true' };
                        }
                    }
                    return null;
                });

                const postX = freshPostBtn ? freshPostBtn.x : compInfo.postCoords.x;
                const postY = freshPostBtn ? freshPostBtn.y : compInfo.postCoords.y;

                if (isDryRun) {
                    console.log(`🧪 [Dry Run] المحرر جاهز وزر النشر متاح عند (${Math.round(postX)}, ${Math.round(postY)}) للمجموعة [${selected.name}] — تم إيقاف النشر الفعلي لوضع الاختبار.`);
                    successCount++;
                    sharedGroupNames.push({
                        name: selected.name,
                        groupUrl: knownGroupUrlMap.get(normalizeGroupName(selected.name)) || `https://www.facebook.com/groups/search/?q=${encodeURIComponent(selected.name)}`,
                        postUrl: ''
                    });
                    await page.keyboard.press('Escape');
                    await new Promise(r => setTimeout(r, 800));
                    continue;
                }

                console.log(`🚀 الضغط على زر نشر عند (${Math.round(postX)}, ${Math.round(postY)})${freshPostBtn?.disabled ? ' [الزر معطل!]' : ''}...`);
                await page.mouse.click(postX, postY);

                // === تأكيد النشر ===
                let isReallyPublished = false;
                let postPermalink = null;

                for (let wait = 0; wait < 25; wait++) {
                    await new Promise(r => setTimeout(r, 1000));

                    const check = await page.evaluate(() => {
                        const dialogs = Array.from(document.querySelectorAll('div[role="dialog"]'));
                        const composerStillOpen = dialogs.some(d => {
                            const txt = d.innerText || '';
                            return (txt.includes('إنشاء منشور') || txt.includes('Create post')) && (txt.includes('نشر') || txt.includes('Post') || txt.includes('مشاركة في'));
                        });

                        let toastFound = false;
                        let toastLink = null;
                        let toastText = '';
                        const toastContainers = Array.from(document.querySelectorAll('div[role="alert"], div[aria-live="assertive"]'));

                        for (const toast of toastContainers) {
                            const txt = (toast.innerText || '').trim();
                            if (txt.length > 3 && txt.length < 200) {
                                if (txt.includes('تمت مشاركة') || txt.includes('تم نشر') ||
                                    txt.includes('تمت المشاركة') || txt.includes('Posted') ||
                                    txt.includes('Shared to') || txt.includes('Your post is now') ||
                                    txt.includes('قيد المراجعة') || txt.includes('بانتظار موافقة')) {
                                    toastFound = true;
                                    toastText = txt;
                                    const links = Array.from(toast.querySelectorAll('a'));
                                    for (const a of links) {
                                        const href = a.href || '';
                                        if (href.includes('/permalink/') || (href.includes('/groups/') && href.includes('/posts/'))) {
                                            toastLink = href;
                                            break;
                                        }
                                    }
                                    break;
                                }
                            }
                        }

                        return { composerStillOpen, toastFound, toastLink, toastText };
                    });

                    if (check.toastFound) {
                        isReallyPublished = true;
                        if (check.toastLink) postPermalink = check.toastLink;
                        console.log(`🎉 تأكيد حقيقي! فيسبوك عرض toast نجاح: "${check.toastText}"`);
                        if (postPermalink) console.log(`🔗 رابط المنشور: ${postPermalink}`);
                        break;
                    }

                    if (check.composerStillOpen) {
                        if (wait === 15) {
                            console.log('⏳ مازال الـ composer مفتوح بعد 15 ثانية...');
                            try { await page.screenshot({ path: path.join(__dirname, `debug_still_open_${attemptCount}.png`) }); } catch (e) {}
                        }
                        continue;
                    }

                    console.log('🔍 النافذة أغلقت - جاري فحص إشعار التأكيد وسلامة النشر...');
                    let foundLateToast = false;
                    for (let extra = 0; extra < 6; extra++) {
                        await new Promise(r => setTimeout(r, 1000));
                        const lateCheck = await page.evaluate(() => {
                            let found = false;
                            let link = null;
                            let text = '';
                            const toasts = Array.from(document.querySelectorAll('div[role="alert"], div[aria-live="assertive"]'));
                            for (const toast of toasts) {
                                const txt = (toast.innerText || '').trim();
                                if (txt.length > 3 && txt.length < 200 &&
                                    (txt.includes('تمت مشاركة') || txt.includes('تم نشر') ||
                                        txt.includes('تمت المشاركة') || txt.includes('Posted') ||
                                        txt.includes('Shared to') || txt.includes('Your post is now') ||
                                        txt.includes('قيد المراجعة') || txt.includes('بانتظار موافقة'))) {
                                    found = true;
                                    text = txt;
                                    const links = Array.from(toast.querySelectorAll('a'));
                                    for (const a of links) {
                                        const href = a.href || '';
                                        if (href.includes('/permalink/') || (href.includes('/groups/') && href.includes('/posts/'))) {
                                            link = href;
                                            break;
                                        }
                                    }
                                    break;
                                }
                            }
                            return { found, link, text };
                        });
                        if (lateCheck.found) {
                            isReallyPublished = true;
                            if (lateCheck.link) postPermalink = lateCheck.link;
                            console.log(`🎉 تأكيد إشعار فيسبوك بعد ${extra + 1} ثانية: "${lateCheck.text}"`);
                            if (postPermalink) console.log(`🔗 رابط المنشور: ${postPermalink}`);
                            foundLateToast = true;
                            break;
                        }
                    }

                    if (!foundLateToast) {
                        const errorCheck = await page.evaluate(() => {
                            const bodyTxt = document.body.innerText || '';
                            const alerts = Array.from(document.querySelectorAll('div[role="alert"]')).map(a => a.innerText || '').join(' ');
                            const combined = (bodyTxt + ' ' + alerts).toLowerCase();
                            const isBlocked = combined.includes('تم تقييد حسابك') || combined.includes('أنت ممنوع مؤقتاً') ||
                                combined.includes('تعذر إكمال هذا الإجراء') || combined.includes('لا يمكنك النشر') ||
                                combined.includes('تعذر نشر') || combined.includes('temporarily blocked') ||
                                combined.includes("couldn't share") || combined.includes('you are restricted');
                            return { isBlocked };
                        });

                        if (errorCheck.isBlocked) {
                            console.warn(`❌ تم رصد رسالة تقييد أو خطأ من فيسبوك.`);
                            isReallyPublished = false;
                        } else {
                            isReallyPublished = true;
                            console.log(`✅ تم تأكيد إغلاق المحرر بنجاح وإرسال المشاركة إلى المجموعة [${selected.name}].`);
                        }
                    }
                    break;
                }

                if (!isReallyPublished) {
                    console.warn(`❌ فشل النشر في هذه المجموعة، الانتقال للتالية...`);
                    try { await page.screenshot({ path: path.join(__dirname, `debug_failed_${attemptCount}.png`) }); } catch (e) {}
                    await page.keyboard.press('Escape');
                    await new Promise(r => setTimeout(r, 1000));
                    continue;
                }

                // تم النشر الفعلي الحقيقي المؤكد بنجاح
                successCount++;
                const finalGroupName = selected.name || currentTarget.name;
                const finalNormalized = normalizeGroupName(finalGroupName);

                let capturedGroupUrl = null;
                try {
                    const currentPageUrl = page.url();
                    if (currentPageUrl.includes('/groups/') && !currentPageUrl.includes('/search/')) {
                        const groupMatch = currentPageUrl.match(/(https:\/\/www\.facebook\.com\/groups\/[^/?]+)/);
                        if (groupMatch) capturedGroupUrl = groupMatch[1] + '/';
                    }
                } catch (e) {}

                const realGroupUrl = capturedGroupUrl
                    || knownGroupUrlMap.get(finalNormalized)
                    || `https://www.facebook.com/groups/search/?q=${encodeURIComponent(finalGroupName)}`;
                // رابط المنشور الحقيقي في الجروب من فيسبوك نفسه (المشاركات اللي على البوست الأصلي)
                const graphLink = await fetchLatestGroupShareLink(post, reportedShareIds);
                if (graphLink) postPermalink = graphLink;
                // نقبل بس لينك بوست جوه جروب (مش لينك الجروب ولا لينك البوست الأصلي)
                if (postPermalink && !isGroupPostLink(postPermalink)) postPermalink = null;
                const groupTrackingLink = postPermalink || realGroupUrl;

                if (postPermalink) {
                    console.log(`🔗 رابط المنشور في الجروب: ${postPermalink}`);
                } else {
                    console.log(`🔗 رابط الجروب: ${realGroupUrl}`);
                }

                sharedGroupNames.push({
                    name: finalGroupName,
                    groupUrl: realGroupUrl,
                    postUrl: postPermalink || null
                });

                // تحديث سجل الدورة المستمر فوراً بعد كل نشر ناجح لمنع أي تكرار مستقبلي
                const nowIso = new Date().toISOString();
                if (currentTarget.isNewCycle && wrappedCycleDuringRun) {
                    rotationState.cycleNumber = (rotationState.cycleNumber || 1) + 1;
                    rotationState.usedInCurrentCycle = [];
                    wrappedCycleDuringRun = false;
                }
                if (!rotationState.usedInCurrentCycle.includes(finalNormalized)) {
                    rotationState.usedInCurrentCycle.push(finalNormalized);
                }
                rotationState.lastSharedAtByGroup[finalNormalized] = nowIso;
                saveRotationState(rotationState);

                const singleProgressMsg = `✅ <b>${successCount}/${TARGET_SUCCESS_COUNT}</b> · ${finalGroupName}\n` +
                    (postPermalink
                        ? `🔗 ${postPermalink}${/pending_posts/.test(postPermalink) ? '\n⏳ مستني موافقة أدمن الجروب' : ''}`
                        : `📄 لينك البوست في الجروب لسه ماظهرش · المنشور الأصلي: ${targetPostUrl}`);
                await sendTelegramAlert(singleProgressMsg);

                await new Promise(r => setTimeout(r, 3000));

                if (successCount < TARGET_SUCCESS_COUNT) {
                    const randomSec = Math.floor(Math.random() * (60 - 30 + 1)) + 30;
                    console.log(`⏳ انتظار فاصل أمان عشوائي ${randomSec} ثانية قبل الانتقال للمجموعة التالية...`);
                    for (let s = 0; s < randomSec; s++) {
                        if (isAbortRequested) break;
                        await new Promise(r => setTimeout(r, 1000));
                    }
                    if (isAbortRequested) break;
                }

            } catch (err) {
                console.error(`❌ خطأ أثناء مشاركة ${currentTarget ? currentTarget.name : 'المجموعة'}:`, err.message);
                await new Promise(r => setTimeout(r, 3000));
            }
        }
    } finally {
        try { await browser.close(); } catch (e) {}
        activeBrowser = null;
    }

    if (isDryRun) {
        return {
            success: successCount > 0,
            dryRun: true,
            count: successCount,
            attempts: attemptCount,
            groups: sharedGroupNames,
            discoveredTotal: rotationState.discoveredGroups?.length || 0,
            headline
        };
    }

    if (sharedGroupNames.length > 0) {
        rotationState.lastBatchGroups = sharedGroupNames.map(g => normalizeGroupName(g.name));
        const knownNorm = new Set((rotationState.discoveredGroups || []).map(normalizeGroupName));
        const totalKnown = knownNorm.size;
        const usedOfKnown = rotationState.usedInCurrentCycle.filter(n => knownNorm.has(normalizeGroupName(n))).length;
        if (totalKnown > 0 && usedOfKnown >= totalKnown) {
            rotationState.cycleNumber = (rotationState.cycleNumber || 1) + 1;
            rotationState.usedInCurrentCycle = [];
        }
        saveRotationState(rotationState);
    }

    if (isAbortRequested) {
        console.log(`\n🛑 تم إيقاف المشاركة يدوياً بواسطة المستخدم. تم التوقف بعد ${successCount} مجموعة.`);
        const abortMsg = `🛑 <b>تم إيقاف المشاركة في مجموعات فيسبوك بنجاح!</b>\n` +
            `━━━━━━━━━━━━━━━━━━━━\n` +
            `⏹️ تم إيقاف العملية فوراً بناءً على طلبك.\n` +
            `📊 <b>ما تم إنجازه قبل الإيقاف:</b> نُشر في <b>${successCount} مجموعات</b> بنجاح.\n` +
            `🛡️ تم إغلاق المتصفح وحفظ التقدم بأمان.\n\n` +
            `💡 <i>عندما تريد النشر مجدداً، أرسل كلمة <b>انشر</b> أو <b>شغل</b>.</i>`;
        await sendTelegramAlert(abortMsg);
        return { success: true, count: successCount, stoppedByUser: true };
    }

    console.log(`\n🎉 اكتملت المهمة! نجحت المشاركة في ${successCount} مجموعات من أصل ${attemptCount} محاولات.`);

    try {
        let history = [];
        const HISTORY_PATH = historyPath();
        if (fs.existsSync(HISTORY_PATH)) {
            try { history = JSON.parse(fs.readFileSync(HISTORY_PATH, 'utf8')); } catch (e) {}
        }
        history.unshift({
            date: new Date().toISOString(),
            targetPostUrl,
            headline,
            successCount,
            totalAttempts: attemptCount,
            targetGoal: TARGET_SUCCESS_COUNT,
            groups: sharedGroupNames
        });
        fs.writeFileSync(HISTORY_PATH, JSON.stringify(history.slice(0, 100), null, 2), 'utf8');
    } catch (e) {}

    // محاولة أخيرة لجيب لينكات البوستات اللي في الجروبات قبل التقرير النهائي (فيسبوك ساعات بيتأخر)
    const missing = sharedGroupNames.filter(g => !g.postUrl);
    if (missing.length > 0 && post.pageToken && post.graphPostId) {
        try {
            const res = await fetch('https://graph.facebook.com/v21.0/' + post.graphPostId + '/sharedposts?fields=id,permalink_url&limit=50', { headers: { Authorization: 'Bearer ' + post.pageToken } });
            const fresh = ((await res.json()).data || []).filter(x => isGroupPostLink(x.permalink_url) && !reportedShareIds.has(x.id));
            const groupKey = (u) => ((String(u || '').match(/\/groups\/([^/?]+)/) || [])[1] || '');
            for (const g of missing) {
                // نطابق بالجروب نفسه؛ ولو فاضل جروب واحد ولينك واحد يبقوا لبعض
                let hit = fresh.find(x => groupKey(g.groupUrl) && groupKey(x.permalink_url) === groupKey(g.groupUrl));
                if (!hit && missing.length === 1 && fresh.length === 1) hit = fresh[0];
                if (hit) { g.postUrl = hit.permalink_url; reportedShareIds.add(hit.id); fresh.splice(fresh.indexOf(hit), 1); }
            }
        } catch (e) {}
    }
    const groupsList = sharedGroupNames.map((g, idx) => `${idx + 1}. ${g.name}${g.postUrl ? '\n🔗 ' + g.postUrl : ''}`).join('\n\n') + `\n\n📄 <b>المنشور الأصلي:</b>\n${targetPostUrl}`;

    const finalReportMsg = `🎉 <b>خلصت المشاركة: ${successCount} من ${TARGET_SUCCESS_COUNT} جروب</b>\n\n` +
        `🏢 <b>${activePage.name}</b>\n\n` +
        `${groupsList}`;
    await sendTelegramAlert(finalReportMsg);

    return { success: true, count: successCount, attempts: attemptCount, groups: sharedGroupNames, headline };
}

function isGroupPostLink(u) {
    return /facebook\.com\/groups\/[^/]+\/(permalink|posts|pending_posts)\/\d+/.test(String(u || ''));
}

// يجيب رابط آخر مشاركة للبوست في جروب من Graph API (محتاج توكن الصفحة ورقم البوست)
async function fetchLatestGroupShareLink(post, reported) {
    if (!post || !post.pageToken || !post.graphPostId) return null;
    for (let i = 0; i < 4; i++) {
        await new Promise(r => setTimeout(r, i === 0 ? 4000 : 6000));
        try {
            const res = await fetch('https://graph.facebook.com/v21.0/' + post.graphPostId + '/sharedposts?fields=id,permalink_url,created_time&limit=25', {
                headers: { Authorization: 'Bearer ' + post.pageToken }
            });
            const data = await res.json();
            const fresh = (data.data || [])
                .filter(x => x.permalink_url && /\/groups\//.test(x.permalink_url) && !reported.has(x.id))
                .sort((a, b) => new Date(b.created_time) - new Date(a.created_time))[0];
            if (fresh) { reported.add(fresh.id); return fresh.permalink_url; }
        } catch (e) {}
    }
    return null;
}

// قراءة كل الجروبات اللي الصفحة منضمة ليها (من نافذة "مشاركة في مجموعة") من غير ما ينشر حاجة
async function scanPageGroups(pageCfg) {
    activePage = normalizePageCfg(pageCfg);
    activeTelegram = (pageCfg && pageCfg.telegram) || null;
    const puppeteer = await getPuppeteer();
    const browser = await puppeteer.launch({
        executablePath: CHROME_PATH,
        userDataDir: SESSION_DIR,
        headless: showBrowserLive() ? false : 'new',
        defaultViewport: null,
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-notifications', '--window-size=1280,1000']
    });
    activeBrowser = browser;
    try {
        const page = await browser.newPage();
        await page.setViewport({ width: 1440, height: 950 });
        await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36 Edg/122.0.0.0');
        const switchedOk = await ensurePageProfileActive(page);

        const loggedOut = await page.evaluate(() =>
            Boolean(document.querySelector('input[name="email"], input[name="pass"], form[action*="login"]'))
        ).catch(() => false);
        if (loggedOut) return { success: false, error: 'NOT_LOGGED_IN', groups: [] };
        if (!switchedOk) return { success: false, error: 'SWITCH_FAILED', groups: [] };

        let shareWindowOpened = false;
        for (let attempt = 1; attempt <= 3; attempt++) {
            const clicked = await findAndClickPostShareButton(page, null, null);
            if (!clicked) continue;
            shareWindowOpened = true;
            const opened = await openGroupPickerFromShareMenu(page);
            if (!opened) { await page.keyboard.press('Escape'); continue; }
            const groups = await discoverLivePickerGroups(page);
            await page.keyboard.press('Escape');
            if (groups.length > 0) {
                return { success: true, groups: groups.map(g => ({ name: g.name, privacy: g.badge || '' })) };
            }
        }
        // فيسبوك مش بيظهر خيار "مجموعة" في المشاركة لو الصفحة مش منضمة لأي جروب
        return { success: false, error: shareWindowOpened ? 'NO_GROUPS_JOINED' : 'NO_POST_TO_SHARE', groups: [] };
    } finally {
        try { await browser.close(); } catch (e) {}
        activeBrowser = null;
    }
}

// نافذة Chrome عادية بملف البوت الشخصي: صاحب الحساب يسجّل دخوله بنفسه ويقفلها
function openLoginWindow(timeoutMs = 10 * 60 * 1000) {
    return new Promise((resolve, reject) => {
        const child = require('child_process').spawn(CHROME_PATH, [
            `--user-data-dir=${SESSION_DIR}`, '--no-first-run', '--no-default-browser-check',
            '--disable-background-mode', '--hide-crash-restore-bubble', '--start-maximized', '--new-window', 'https://www.facebook.com/login'
        ], { stdio: 'ignore' });
        const timer = setTimeout(() => child.kill(), timeoutMs);
        child.on('error', e => { clearTimeout(timer); reject(e); });
        child.on('exit', () => { clearTimeout(timer); setTimeout(resolve, 2000); });
    });
}

// هل ملف البوت الشخصي مسجّل دخول فيسبوك؟
async function isFacebookLoggedIn() {
    const puppeteer = await getPuppeteer();
    const browser = await puppeteer.launch({ executablePath: CHROME_PATH, userDataDir: SESSION_DIR, headless: 'new', args: ['--disable-notifications'] });
    try {
        const page = await browser.newPage();
        await page.goto('https://www.facebook.com/', { waitUntil: 'domcontentloaded', timeout: 35000 });
        return (await page.cookies('https://www.facebook.com')).some(c => c.name === 'c_user' && c.value);
    } finally {
        await browser.close().catch(() => {});
    }
}

module.exports = {
    openLoginWindow,
    isFacebookLoggedIn,
    generateGroupCaption,
    shareToGroups,
    scanPageGroups,
    generateViralHookWithGroq,
    sendTelegramAlert,
    abortCurrentSharing,
    normalizeGroupName,
    loadRotationState,
    buildDiverseTargetQueue
};

if (require.main === module) {
    const samplePost = {
        url: 'https://www.facebook.com/photo/?fbid=122107818032889779&set=a.122102545322889779',
        content: 'عايز نشاطك التجاري يظهر بشكل أقوى على خرائط جوجل؟ السر مش بس إنك تعمل Google Business Profile… السر إنك تعمله صح.'
    };
    shareToGroups(samplePost).catch(console.error);
}
