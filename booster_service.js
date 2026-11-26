let puppeteerInstance = null;
async function getPuppeteer() {
    if (!puppeteerInstance) {
        try {
            const dynamicImport = new Function('specifier', 'return import(specifier)');
            const mod = await dynamicImport('puppeteer-core');
            puppeteerInstance = mod.default || mod;
        } catch (e) {
            console.error('Puppeteer dynamic load failed:', e.message);
            throw new Error('تعذر تحميل محرك المتصفح Puppeteer.');
        }
    }
    return puppeteerInstance;
}
const path = require('path');
const os = require('os');
const fs = require('fs');
require('dotenv').config();
const { detectGender } = require('./gender_detector');

const ACCOUNTS_FILE = path.join(__dirname, 'fb_booster_accounts.json');
const COMMENTS_FILE = path.join(__dirname, 'booster_comments.txt');
const BOOSTER_CONFIG_FILE = path.join(__dirname, 'fb_booster_config.json');
const PROFILES_DIR = path.join(__dirname, 'fb_profiles');

if (!process.env.VERCEL) {
    try {
        if (!fs.existsSync(PROFILES_DIR)) {
            fs.mkdirSync(PROFILES_DIR, { recursive: true });
        }
    } catch (e) {}
}

const CHROME_PATHS = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(os.homedir(), 'AppData\\Local\\Google\\Chrome\\Application\\chrome.exe'),
    path.join(os.homedir(), 'AppData\\Local\\Google\\Chrome SxS\\Application\\chrome.exe')
];
const CHROME_PATH = CHROME_PATHS.find(p => fs.existsSync(p)) || CHROME_PATHS[0];

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

let sendTelegramAlert = null;
try {
    const worker = require('./fb_auto_worker');
    sendTelegramAlert = worker.sendTelegramAlert;
} catch (e) {}

async function notifyTelegram(html) {
    if (typeof sendTelegramAlert === 'function') {
        try {
            await sendTelegramAlert(html);
        } catch (e) {}
    }
}

function randomBetween(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
}

// استخراج مفتاح Groq API
function getGroqApiKey() {
    if (process.env.GROQ_API_KEY && process.env.GROQ_API_KEY.trim()) return process.env.GROQ_API_KEY.trim();
    try {
        const autoCfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'auto_reply_config.json'), 'utf8'));
        const pId = Object.keys(autoCfg.pages || {})[0];
        if (pId && autoCfg.pages[pId]?.groqApiKey) return autoCfg.pages[pId].groqApiKey.trim();
        if (autoCfg.global?.groqApiKey) return autoCfg.global.groqApiKey.trim();
    } catch (e) {}
    try {
        const clientCfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'client_config.json'), 'utf8'));
        if (clientCfg.groq_api_key) return clientCfg.groq_api_key.trim();
    } catch (e) {}
    return '';
}

// قراءة إعدادات المعزز
function loadBoosterConfig() {
    const defaults = {
        autoBoostNewPosts: true,
        conversationThreads: true,
        randomizeTasks: true,
        useGroqAi: true,
        doLike: true,
        doComment: true,
        doShare: true,
        showBrowser: false,
        minDelaySec: 25,
        maxDelaySec: 45
    };
    if (!fs.existsSync(BOOSTER_CONFIG_FILE)) return defaults;
    try {
        return { ...defaults, ...JSON.parse(fs.readFileSync(BOOSTER_CONFIG_FILE, 'utf8')) };
    } catch (e) {
        return defaults;
    }
}

function saveBoosterConfig(cfg) {
    fs.writeFileSync(BOOSTER_CONFIG_FILE, JSON.stringify(cfg, null, 2), 'utf8');
}

// حالة المعزز الحالية
let boosterState = {
    isRunning: false,
    isAbortRequested: false,
    currentPostUrl: '',
    totalPosts: 0,
    currentPostIndex: 0,
    totalAccounts: 0,
    currentAccountIndex: 0,
    currentAccountName: '',
    statusText: 'جاهز للاستخدام',
    logs: []
};

let activeBrowser = null;

function addLog(msg, type = 'info') {
    const time = new Date().toLocaleTimeString('ar-EG', { hour12: false });
    const logItem = { time, message: msg, type };
    boosterState.logs.unshift(logItem);
    if (boosterState.logs.length > 150) boosterState.logs.pop();
    console.log(`[Booster ${time}] ${msg}`);
}

function loadAccounts() {
    if (!fs.existsSync(ACCOUNTS_FILE)) return [];
    try {
        return JSON.parse(fs.readFileSync(ACCOUNTS_FILE, 'utf8'));
    } catch (e) {
        return [];
    }
}

function saveAccounts(accounts) {
    fs.writeFileSync(ACCOUNTS_FILE, JSON.stringify(accounts, null, 2), 'utf8');
}

function removeEmojis(text) {
    if (!text) return '';
    return text
        .replace(/\p{Extended_Pictographic}|\p{Emoji_Presentation}|\p{Emoji}\uFE0F?/gu, '')
        .replace(/[\u{1F600}-\u{1F64F}\u{1F300}-\u{1F5FF}\u{1F680}-\u{1F6FF}\u{1F1E0}-\u{1F1FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F900}-\u{1F9FF}\u{1F018}-\u{1F270}\u{238C}-\u{2454}\u{20D0}-\u{20FF}\u{FE0F}]/gu, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function loadComments() {
    if (!fs.existsSync(COMMENTS_FILE)) {
        return ['ما شاء الله بالتوفيق والنجاح دائماً', 'شغل احترافي وممتاز جداً'];
    }
    const lines = fs.readFileSync(COMMENTS_FILE, 'utf8')
        .split('\n')
        .map(l => removeEmojis(l.trim()))
        .filter(l => l.length > 0 && !l.startsWith('#'));
    return lines;
}

function saveComments(commentsList) {
    const text = (commentsList || []).map(c => removeEmojis(c)).join('\n');
    fs.writeFileSync(COMMENTS_FILE, text, 'utf8');
}

let groqAuthFailureWarned = false;

// استدعاء موحد لنموذج openai/gpt-oss-120b عبر Groq مع معالجة أخطاء المصادقة وحدود التوكنز للتفكير
async function callGroqChat({ messages, temperature = 0.85, max_tokens = 650, response_format = null }) {
    const apiKey = getGroqApiKey();
    if (!apiKey) {
        addLog('⚠️ لا يوجد مفتاح Groq API مضبوط — سيتم استخدام البديل المحلي.', 'warning');
        return { ok: false, error: 'missing_api_key' };
    }

    const body = {
        model: 'openai/gpt-oss-120b',
        messages,
        temperature,
        max_tokens,
        reasoning_effort: 'low'
    };
    if (response_format) body.response_format = response_format;

    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${apiKey}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(body),
                signal: AbortSignal.timeout(25000)
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok || data.error) {
                const code = data.error?.code || res.status;
                const msg = data.error?.message || `HTTP ${res.status}`;
                if ((res.status === 429 || code === 'rate_limit_exceeded') && attempt === 0) {
                    const secMatch = msg.match(/try again in ([\d.]+)s/i);
                    const waitMs = Math.min(10000, Math.max(2500, Math.ceil((secMatch ? Number(secMatch[1]) : 5) * 1000) + 500));
                    console.warn(`[Groq 429 Rate Limit] انتظار ${(waitMs / 1000).toFixed(1)} ثانية لإعادة المحاولة...`);
                    await sleep(waitMs);
                    continue;
                }
                console.warn(`[Groq openai/gpt-oss-120b Error ${code}]: ${msg}`);
                if (res.status === 401 || code === 'invalid_api_key') {
                    addLog(`❌ مفتاح Groq API منتهي أو غير صالح (${code}) — يرجى تحديث GROQ_API_KEY لتفعيل تحليل الكابشن بالذكاء الاصطناعي.`, 'warning');
                    if (!groqAuthFailureWarned) {
                        groqAuthFailureWarned = true;
                        notifyTelegram('⚠️ <b>تنبيه Groq API:</b> مفتاح Groq الحالي غير صالح (401 invalid_api_key). يرجى تحديث <code>GROQ_API_KEY</code> ليتمكن البوت من تحليل الكابشن عبر <code>openai/gpt-oss-120b</code>.').catch(() => {});
                    }
                }
                return { ok: false, error: code, message: msg };
            }
            const content = data.choices?.[0]?.message?.content?.trim() || '';
            return { ok: Boolean(content), content };
        } catch (e) {
            if (attempt === 0) {
                await sleep(1500);
                continue;
            }
            console.warn('[Groq openai/gpt-oss-120b Request Error]:', e.message);
            return { ok: false, error: 'network_error', message: e.message };
        }
    }
    return { ok: false, error: 'retry_exhausted' };
}

// تحليل موضوع المنشور والنقاط الأساسية من الكابشن باستخدام openai/gpt-oss-120b
async function analyzePostTopicWithGroq(postContent = '') {
    const cleanCaption = String(postContent || '').trim();
    if (cleanCaption.length < 15) return null;

    const systemPrompt = `أنت محلل محتوى تسويقي خبير.
اقرأ كابشن منشور فيسبوك التالي بدقة واستخرج موضوعه الأساسي ونقاطه الفعلية المذكورة في النص فقط (بدون أي تخمين خارج الكابشن).
أخرج النتيجة بصيغة JSON فقط بهذا الشكل:
{
  "topic": "الموضوع الأساسي للمنشور باختصار واضح",
  "serviceOrProduct": "اسم الخدمة أو المنتج المحدد في الكابشن",
  "keyPoints": ["نقطة فعلية 1 من الكابشن", "نقطة فعلية 2 من الكابشن", "نقطة فعلية 3"],
  "customerPainOrGoal": "المشكلة أو الهدف الذي يخاطبه المنشور"
}`;

    const res = await callGroqChat({
        messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: `كابشن المنشور:\n${cleanCaption.substring(0, 1800)}` }
        ],
        temperature: 0.3,
        max_tokens: 500,
        response_format: { type: 'json_object' }
    });

    if (res.ok && res.content) {
        try {
            const parsed = JSON.parse(res.content);
            if (parsed && parsed.topic) {
                addLog(`🧠 [تحليل الكابشن - gpt-oss-120b]: الموضوع="${parsed.topic}" | الخدمة="${parsed.serviceOrProduct || '-'}"`);
                return parsed;
            }
        } catch (e) {
            console.warn('[Groq Topic JSON Parse Error]:', e.message);
        }
    }
    return null;
}

// البحث عن كابشن المنشور تلقائياً من scheduled_posts.json أو استخراجه من صفحة المنشور عند عدم تمريره
async function resolveCaptionForPost(postUrl, providedContent = '', sampleAccount = null, isHeadless = true) {
    const trimmed = String(providedContent || '').trim();
    if (trimmed.length >= 15) return trimmed;

    // 1. البحث في scheduled_posts.json عبر معرف المنشور في الرابط
    try {
        const postsPath = path.join(__dirname, 'scheduled_posts.json');
        if (fs.existsSync(postsPath)) {
            const posts = JSON.parse(fs.readFileSync(postsPath, 'utf8'));
            const idMatch = String(postUrl || '').match(/(\d{10,})/g);
            const postIds = idMatch || [];
            const found = posts.find(p => {
                if (!p || !p.content) return false;
                if (p.postUrl && cleanPostUrl(p.postUrl) === cleanPostUrl(postUrl)) return true;
                const fbId = String(p.publishResults?.facebook?.post_id || p.publishResults?.facebook?.id || '');
                return postIds.some(id => (p.postUrl && p.postUrl.includes(id)) || fbId.includes(id));
            });
            if (found && found.content && found.content.trim().length >= 15) {
                addLog(`📄 تم جلب كابشن المنشور تلقائياً من سجل الجدولة (${found.content.trim().slice(0, 45)}...).`);
                return found.content.trim();
            }
        }
    } catch (e) {}

    // 2. قراءة كابشن المنشور مباشرة من صفحة فيسبوك إذا لم يكن مسجلاً محلياً
    if (sampleAccount && sampleAccount.profileFolder) {
        let browser;
        try {
            const puppeteer = await getPuppeteer();
            browser = await puppeteer.launch({
                executablePath: CHROME_PATH,
                userDataDir: sampleAccount.profileFolder,
                headless: isHeadless ? 'new' : false,
                args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-notifications', '--window-size=1280,800']
            });
            const pages = await browser.pages();
            const page = pages[0] || await browser.newPage();
            await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36');
            await page.goto(postUrl, { waitUntil: 'domcontentloaded', timeout: 35000 });
            await sleep(3000);
            const scraped = await page.evaluate(() => {
                const msgEl = document.querySelector('div[data-ad-preview="message"], div[data-ad-comet-preview="message"]');
                if (msgEl && msgEl.innerText && msgEl.innerText.trim().length >= 15) {
                    return msgEl.innerText.trim();
                }
                const metaDesc = document.querySelector('meta[name="description"], meta[property="og:description"]');
                if (metaDesc && metaDesc.content && metaDesc.content.trim().length >= 15) {
                    return metaDesc.content.trim();
                }
                const main = document.querySelector('div[role="main"], div[role="article"]');
                return main ? (main.innerText || '').trim().slice(0, 1200) : '';
            });
            await browser.close();
            if (scraped && scraped.length >= 15) {
                addLog(`🌐 تم استخراج كابشن المنشور مباشرة من فيسبوك (${scraped.slice(0, 45)}...).`);
                return scraped;
            }
        } catch (e) {
            if (browser) try { await browser.close(); } catch (_) {}
        }
    }

    return '';
}

// كشف موضوع المنشور محلياً كبديل طوارئ فقط عند تعذر الاتصال بـ Groq
function detectTopicFallbackBucket(postContent = '') {
    const t = String(postContent || '').toLowerCase();
    if (t.includes('خرائط جوجل') || t.includes('google maps') || t.includes('google business')) {
        return {
            maleComments: ['موضوع الظهور على خرائط جوجل ده مهم جداً لأي محل أو شركة دلوقتي', 'فعلاً ناس كتير بتدور على جوجل مابس قبل ما تروح أي مكان، تظبيط الملف بيفرق جداً'],
            femaleComments: ['فعلاً الظهور على خرائط جوجل وتقييمات العملاء بقوا أهم حاجة لأي نشاط دلوقتي', 'أنا كنت بدور على حد يظبطلي بيانات النشاط على خرائط جوجل واللوكيشن بشكل صح'],
            pairs: [{ question: 'لو النشاط متسجل على خرائط جوجل بس مش ظاهر في البحث القريب، بتقدروا تحسنوه؟', review: 'أيوة عن تجربة فريق العمل ظبطولي الحساب على خرائط جوجل والظهور فرق جداً في المكالمات' }]
        };
    }
    if (t.includes('مطعم') || t.includes('كافيه') || t.includes('منيو') || t.includes('مطبخ') || t.includes('pos')) {
        return {
            maleComments: ['سيستم إدارة المطاعم ومتابعة المطبخ بيوفر وقت ومجهود كبير فعلاً بدل الورق', 'ربط الكاشير مع المطبخ وتقارير المبيعات بيظبط شغل أي مطعم أو كافيه'],
            femaleComments: ['تنظيم الطلبات والمنيو في سيستم واحد للمطعم بيمنع لخبطة كتير في الشغل', 'فكرة متابعة المطبخ وتحليل أكتر الأطباق طلبًا ممتازة جداً لأصحاب الكافيهات والمطاعم'],
            pairs: [{ question: 'هو سيستم المطاعم ده بيشتغل أونلاين لمتابعة المبيعات والمنيو من الموبايل؟', review: 'أيوه يا غالي شغال ومرتب جداً في متابعة الطلبات والمطبخ والتقارير، فريق العمل شرحوه ليا بالتفصيل' }]
        };
    }
    if (t.includes('توثيق') || t.includes('meta verification') || t.includes('ميتا')) {
        return {
            maleComments: ['توثيق حساب ميتا وتجهيز المستندات صح بيحمي الحسابات الإعلانية من مشاكل كتير', 'خطوة مراجعة الأوراق قبل التقديم على التوثيق بتوفر وقت ومجهود كبير'],
            femaleComments: ['فعلاً موضوع تجهيز المستندات واستيفاء شروط التوثيق مهم جداً قبل التقديم', 'كتير بيقدموا على التوثيق ويترفض بسبب تفاصيل بسيطة في البيانات، التنظيم بيفرق جداً'],
            pairs: [{ question: 'تجهيز ومراجعة المستندات لتوثيق حساب ميتا بياخد وقت قد إيه؟', review: 'الشباب راجعولي الأوراق ورتبوا الخطوات معايا بسرعة ومرتبين جداً في المتابعة' }]
        };
    }
    if (t.includes('موقع') || t.includes('متجر') || t.includes('website') || t.includes('تطوير المواقع')) {
        return {
            maleComments: ['فعلاً الموقع الإلكتروني المرتب بيفرق جداً في ثقة العميل بدل الاعتماد على الصفحة بس', 'الموقع السريع هو واجهة الشغل الحقيقية وأول حاجة بتطمن العميل'],
            femaleComments: ['كلام مظبوط جداً، وجود موقع واضح للنشاط بيسهل على العميل يطلب ويثق في المكان', 'تصميم الموقع بشكل مرتب وسريع فعلاً بيجيب عملاء جادين أكتر'],
            pairs: [{ question: 'لو عايز أعمل موقع متجاوب مع الموبايل لعرض خدماتي، التنفيذ بياخد قد إيه؟', review: 'فريق العمل عملولي الموقع سريع ومرتب جداً وبيظهر كويس على الموبايل، تعاملهم محترم' }]
        };
    }
    if (t.includes('تطبيق') || t.includes('موبايل') || t.includes('app')) {
        return {
            maleComments: ['تطبيق الموبايل للنشاط بيخلي العميل يطلب بسهولة ويفضل فاكر المكان دايماً', 'فعلاً تجربة المستخدم السهلة في تطبيقات الموبايل بتزود المبيعات بشكل واضح'],
            femaleComments: ['وجود أبلكيشن سهل للعملاء خطوة مهمة جداً لأي مشروع بيكبر', 'العميل فعلاً بيحب الطلب من الموبايل لما يكون التطبيق سريع وبسيط'],
            pairs: [{ question: 'هو تصميم تطبيق الموبايل متاح لأندرويد وآيفون مع لوحة تحكم؟', review: 'أيوة عن تجربة فريق العمل سلموني الشغل منظم جداً مع لوحة متابعة سهلة' }]
        };
    }
    if (t.includes('تعليق') || t.includes('بوت') || t.includes('رد تلقائي')) {
        return {
            maleComments: ['الرد السريع على تعليقات العملاء قبل ما يروحوا لمنافس تاني مهم جداً فعلاً', 'بوت إدارة التعليقات والرد التلقائي بيحل مشكلة ضياع الرسائل وقت الضغط'],
            femaleComments: ['فعلاً العميل لو كتب تعليق ومحدش رد عليه بسرعة بيدور عند غيرنا فوراً', 'فكرة الإعجاب والرد المخصص على التعليقات بتخلي الصفحة نشيطة طول الوقت'],
            pairs: [{ question: 'هل بوت التعليقات بيرد حسب كلام العميل ولا رد واحد ثابت لكل الناس؟', review: 'لا بيرد ردود ذكية حسب سؤال العميل ومتابعة سريعة جداً، فرق معايا في الردود' }]
        };
    }
    if (t.includes('meta ads') || t.includes('حملة إعلانية') || t.includes('إعلانات')) {
        return {
            maleComments: ['الاستهداف الصح وإعادة الاستهداف في إعلانات ميتا هما اللي بيفرقوا في تكلفة العميل', 'فعلاً مش أي إعلان بيجيب عميل، بناء الجمهور المخصص وتجربة التصميمات مهمين جداً'],
            femaleComments: ['كلام صح جداً، استهداف الجمهور المناسب هو اللي بيخلي الميزانية تجيب نتيجة حقيقية', 'اختبار أكتر من فكرة إعلان وإعادة الاستهداف بيفرقوا جداً في المبيعات'],
            pairs: [{ question: 'إعادة الاستهداف وبناء الجماهير المشابهة بيشتغلوا على أي ميزانية ولا ليهم حد أدنى؟', review: 'الشباب بيظبطوا الاستراتيجية على حسب ميزانيتك ونشاطك وبيتابعوا النتائج أول بأول' }]
        };
    }
    if (t.includes('متابعين') || t.includes('زيادة المتابعين')) {
        return {
            maleComments: ['اختيار الجمهور المصري أو العربي المناسب للنشاط بيفرق كتير في شكل الحساب وثقة الناس', 'فعلاً توسيع قاعدة المتابعين على المنصات الأساسية بيدي مصداقية أكبر للصفحة'],
            femaleComments: ['مهم جداً إن الجمهور يكون مناسب للمجال والبلد المستهدفة مش أي أرقام وخلاص', 'تنوع المنصات واختيار الجمهور الصح بيساعد النشاط ينتشر أسرع'],
            pairs: [{ question: 'هل متاح استهداف جمهور مصري بالكامل لحساب النشاط التجاري؟', review: 'أيوة متاح وبيتم تحديد المنصة والجمهور حسب نشاطك، فريق العمل واضحين جداً في التفاصيل' }]
        };
    }
    return null;
}

// توليد تعليق ذكي مرتبط مباشرة بموضوع المنشور عبر Groq (openai/gpt-oss-120b) مع مراعاة جنس الحساب
async function generateGroqComment(postContent = '', toneIndex = 0, gender = 'male', topicAnalysis = null, avoidComments = []) {
    const isFemale = gender === 'female';

    const femaleTones = [
        'تفاعل مباشر مع نقطة محددة مذكورة في كابشن المنشور بلهجة مصرية نسائية طبيعية',
        'سؤال عملي وذكي يخص الخدمة أو التفاصيل المذكورة في الكابشن تحديداً بلهجة مصرية لطيفة',
        'إبداء رأي إيجابي حول الفكرة أو المشكلة التي يتكلم عنها المنشور في الكابشن',
        'تأكيد أهمية الخدمة أو الموضوع المذكور في الكابشن لأصحاب المشاريع والأنشطة بصيغة مؤنثة',
        'استفسار سريع عن خطوة أو ميزة معينة وردت داخل كابشن المنشور'
    ];

    const maleTones = [
        'تفاعل مباشر مع نقطة محددة مذكورة في كابشن المنشور بلهجة مصرية شبابية طبيعية',
        'سؤال عملي وذكي يخص الخدمة أو التفاصيل المذكورة في الكابشن تحديداً بلهجة مصرية سريعة',
        'إبداء رأي عملي حول الفكرة أو المشكلة التي يناقشها الكابشن',
        'تأكيد أهمية الحل أو الميزة المذكورة في الكابشن للشغل والبيزنس',
        'استفسار سريع عن تفاصيل تخص الموضوع المحدد في كابشن المنشور'
    ];

    const tones = isFemale ? femaleTones : maleTones;
    const chosenTone = tones[toneIndex % tones.length];

    const topicContext = topicAnalysis
        ? `\nتحليل موضوع المنشور المستخرج من الكابشن:\n- الموضوع الأساسي: ${topicAnalysis.topic}\n- الخدمة/المنتج: ${topicAnalysis.serviceOrProduct || topicAnalysis.topic}\n- نقاط الكابشن: ${(topicAnalysis.keyPoints || []).join(' | ')}`
        : '';

    const avoidBlock = avoidComments && avoidComments.length > 0
        ? `\nممنوع تكرار أو تقليد هذه التعليقات المكتوبة مسبقاً:\n- ${avoidComments.slice(-5).join('\n- ')}`
        : '';

    const systemPrompt = isFemale
        ? `أنت فتاة أو سيدة مصرية حقيقية وعادية جداً بتعلقي من الموبايل على فيسبوك.
المهمة: اقرئي كابشن المنشور وحللي موضوعه، ثم اكتبي تعليقاً عفوياً وواقعياً ومختصراً (سطر واحد فقط) مرتبطاً ارتباطاً مباشراً بموضوع المنشور المذكور في الكابشن!
الأسلوب المطلوب لهذا الحساب: (${chosenTone}).${topicContext}${avoidBlock}
الشروط الصارمة جداً والإلزامية:
1. الارتباط بالموضوع: يجب أن يذكر التعليق أو يلمّح بوضوح إلى الخدمة أو المشكلة أو الفكرة المذكورة فعلياً في الكابشن. ممنوع منعاً باتاً كتابة تعليقات عامة تنفع لأي منشور مثل ("بالتوفيق يا رب" أو "شغل عالي" أو "تسلم إيديكم" فقط دون ذكر موضوع المنشور)!
2. جنس المتحدث وصيغة الحديث: أنثى / مؤنث حصراً 100%! تحدثي بصيغة المؤنث بلهجة عامية مصرية طبيعية.
3. ممنوع منعاً باتاً وقطعياً استخدام أي صيغة تذكير لنفسك (ممنوع: "كنت محتاج"، "جربت بنفسي وكنت بدور"، "يا رجالة"، "يا برنس"، "يا غالي").
4. إذا ذكرتي الجهة، اذكري "فريق العمل" أو "الشباب" أو "الناس دي"، وممنوع تماماً كتابة اسم "Raslans" أو أي روابط أو أرقام.
5. ممنوع منعاً باتاً استخدام أي إيموجي أو علامات تنصيص.`
        : `أنت مستخدم مصري (شاب/رجل) حقيقي وعادي جداً بتعلق من الموبايل على فيسبوك.
المهمة: اقرأ كابشن المنشور وحلل موضوعه، ثم اكتب تعليقاً عفوياً وواقعياً ومختصراً (سطر واحد فقط) مرتبطاً ارتباطاً مباشراً بموضوع المنشور المذكور في الكابشن!
الأسلوب المطلوب لهذا الحساب: (${chosenTone}).${topicContext}${avoidBlock}
الشروط الصارمة جداً والإلزامية:
1. الارتباط بالموضوع: يجب أن يذكر التعليق أو يشير بوضوح إلى الخدمة أو المشكلة أو الفكرة المذكورة فعلياً في الكابشن. ممنوع منعاً باتاً كتابة تعليقات عامة تنفع لأي منشور مثل ("بالتوفيق يا رب" أو "شغل عالي" أو "عاش يا شباب" فقط دون ذكر موضوع المنشور)!
2. اللهجة وصيغة الحديث: مصرية عامية طبيعية شبابية 100% (ممنوع الفصحى المتكلفة).
3. إذا ذكرت الجهة، اذكر "فريق العمل" أو "الشباب"، وممنوع تماماً كتابة اسم "Raslans" أو أي روابط أو أرقام.
4. ممنوع منعاً باتاً استخدام أي إيموجي أو علامات تنصيص.`;

    const res = await callGroqChat({
        messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: postContent ? `كابشن المنشور الكامل:\n${postContent.substring(0, 1500)}` : 'منشور عن خدمات التسويق الرقمي وتطوير الأعمال' }
        ],
        temperature: 0.9,
        max_tokens: 550
    });

    if (res.ok && res.content) {
        let comment = res.content.replace(/^["'«»]+|["'«»]+$/g, '').trim();
        comment = removeEmojis(comment);
        if (comment.length > 4 && !comment.includes('AI') && !comment.includes('sorry')) {
            return comment;
        }
    }

    // بدائل مرتبطة بموضوع المنشور في حال تعذر Groq
    const bucket = detectTopicFallbackBucket(postContent);
    if (bucket) {
        const list = isFemale ? bucket.femaleComments : bucket.maleComments;
        return list[toneIndex % list.length];
    }

    const femaleFallbacks = [
        'فكرة المنشور واضحة ومهمة جداً لأي صاحب نشاط بيسعى يطور شغله',
        'التفاصيل دي فعلاً بتفرق مع أي بيزنس عايز ينظم شغله ويوصل لعملاء أكتر'
    ];
    const maleFallbacks = [
        'الكلام في البوست ده في الصميم ومهم جداً لأي صاحب مشروع عايز يكبر شغله',
        'النقط اللي في المنشور دي فعلاً بتفرق جداً في نتائج أي نشاط تجاري'
    ];
    const list = isFemale ? femaleFallbacks : maleFallbacks;
    return list[toneIndex % list.length];
}

// أزواج محادثات تفاعلية احتياطية عامة (تُستخدم فقط إذا لم يتطابق الكابشن مع فئة محددة وتعذر Groq)
const DEFAULT_CONVERSATION_PAIRS = [
    {
        question: 'ممكن تفاصيل أكتر عن الخدمة المذكورة في البوست وإزاي بتناسب طبيعة شغلي؟',
        review: 'أنا اتعاملت مع فريق العمل في النقطة دي بالذات وبجد مجهودهم ممتاز والنتيجة فرقت معايا جداً'
    },
    {
        question: 'لو عايز أبدأ في الموضوع ده لنشاطي التجاري، إيه الخطوات المطلوبة وبياخد وقت قد إيه؟',
        review: 'عن تجربة يا غالي شغلهم مرتب جداً وبيتابعوا معاك خطوة بخطوة وهيفيدوك جداً'
    }
];

// دالة تكييف المحادثة الاحتياطية وفق جنس الحسابين وموضوع الكابشن
function getFallbackConversationPair(genderA = 'male', genderB = 'male', postContent = '') {
    const bucket = detectTopicFallbackBucket(postContent);
    const pool = bucket ? bucket.pairs : DEFAULT_CONVERSATION_PAIRS;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    let q = pick.question;
    let r = pick.review;

    if (genderA === 'female') {
        q = q.replace(/يا رجالة/g, 'يا شباب')
             .replace(/لو سمحت\b/g, 'لو سمحتوا')
             .replace(/عايز أبدأ/g, 'عايزة أبدأ')
             .replace(/كنت محتاج/g, 'كنت محتاجة');
        r = r.replace(/يا غالي/g, 'يا أختي')
             .replace(/هيفيدوك/g, 'هيفيدوكي')
             .replace(/معاك/g, 'معاكي')
             .replace(/اتواصل/g, 'اتواصلي')
             .replace(/هتستفاد/g, 'هتستفادي')
             .replace(/اتوكل/g, 'اتوكلي');
    }
    if (genderB === 'female') {
        r = r.replace(/أنا مجرب/g, 'أنا مجربة')
             .replace(/مجرب شغلهم/g, 'مجربة شغلهم')
             .replace(/كنت محتار/g, 'كنت محتارة');
    }
    return { question: q, review: r };
}

// توليد حوار تفاعلي ثنائي مرتبط مباشرة بموضوع الكابشن عبر openai/gpt-oss-120b مع مراعاة أجناس الحسابين
async function generateGroqConversationPair(postContent = '', genderA = 'male', genderB = 'male', topicAnalysis = null) {
    const isAFemale = genderA === 'female';
    const isBFemale = genderB === 'female';

    const topicContext = topicAnalysis
        ? `\nتحليل الكابشن المستخرج:\n- الموضوع الأساسي: ${topicAnalysis.topic}\n- الخدمة/المنتج المحدد: ${topicAnalysis.serviceOrProduct || topicAnalysis.topic}\n- النقاط المذكورة في البوست: ${(topicAnalysis.keyPoints || []).join(' | ')}\n- الهدف/المشكلة: ${topicAnalysis.customerPainOrGoal || ''}`
        : '';

    const systemPrompt = `أنت خبير سيكولوجية مبيعات وسوشيال ميديا في السوق المصري.
المهمة: اقرأ كابشن المنشور بدقة، ثم ابتكر "حواراً تفاعلياً ثنائياً واقعياً" (2-Person Thread) بين شخصين مصريين عاديين يرتبط ارتباطاً مباشراً 100% بموضوع هذا الكابشن تحديداً.${topicContext}

- الشخص الأول (حساب أ - سؤال عملي عن موضوع الكابشن تحديداً):
  * جنس الحساب: ${isAFemale ? 'أنثى (فتاة/سيدة)' : 'ذكر (شاب/رجل)'}
  * المطلوب: ${isAFemale ? 'تسأل بصيغة المؤنث حصراً عن نقطة أو خدمة محددة مذكورة في الكابشن نفسه بلهجة عامية مصرية طبيعية.' : 'يسأل بصيغة المذكر عن نقطة أو خدمة محددة مذكورة في الكابشن نفسه بلهجة عامية مصرية عفوية.'}
  * ممنوع تماماً طرح سؤال عام لا يخص الكابشن (مثل السؤال عن "باقات السوشيال ميديا" إذا كان الكابشن عن خرائط جوجل أو سيستم مطاعم أو توثيق!).

- الشخص الثاني (حساب ب - شخص يرد بتجربة أو رأي عملي على نفس موضوع الكابشن ويجيب حساب أ):
  * جنس الحساب: ${isBFemale ? 'أنثى (فتاة/سيدة)' : 'ذكر (شاب/رجل)'}
  * أسلوب الحديث عن نفسها/نفسه: ${isBFemale ? 'تتحدث عن تجربتها بصيغة المؤنث ("أنا جربت معاهم..."، "الموضوع ده فرق معايا...")' : 'يتحدث عن تجربته بصيغة المذكر ("أنا جربت معاهم..."، "الشغل ده فرق معايا...")'}
  * مخاطبة الشخص الأول: ${isAFemale
      ? 'خاطب صاحبة السؤال بصيغة المؤنث ("يا أختي", "يا فندم", "هيفيدوكي", "اتواصلي معاهم"). ممنوع مناداتها بصيغة المذكر!'
      : 'خاطب صاحب السؤال بصيغة المذكر ("يا غالي", "يا فندم", "هيفيدوك", "اتواصل معاهم").'}

الشروط الصارمة:
1. الارتباط التام بالكابشن: يجب أن يظهر بوضوح في السؤال والرد أنهما يتكلمان عن نفس موضوع الكابشن المحدد.
2. الطول الطبيعي: كل من السؤال والرد يكون مختصراً وطبيعياً جداً في جملة واحدة أو جملتين قصيرتين كتعليق فيسبوك سريع (بحد أقصى 20 كلمة لكل منهما).
3. لهجة مصرية عامية 100% طبيعية عفوية بدون كلمات فصحى متكلفة أو تكرار "يا فندم".
4. عدم ذكر اسم "Raslans" نهائياً، واستخدام "فريق العمل" أو "الشباب" أو "الناس دي".
5. ممنوع منعاً باتاً أي إيموجي أو رموز تعبيرية.
6. الرد بصيغة JSON حصراً بالشكل:
{
  "question": "نص استفسار الحساب أ المرتبط بالكابشن",
  "review": "نص رد وتجربة الحساب ب على نفس الموضوع"
}`;

    const res = await callGroqChat({
        messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: postContent ? `كابشن المنشور الكامل:\n${postContent.substring(0, 1500)}` : 'منشور عن خدمات التسويق الرقمي وتطوير الأعمال' }
        ],
        temperature: 0.85,
        max_tokens: 650,
        response_format: { type: 'json_object' }
    });

    if (res.ok && res.content) {
        try {
            const parsed = JSON.parse(res.content);
            if (parsed.question && parsed.review) {
                return {
                    question: removeEmojis(parsed.question.replace(/^["']|["']$/g, '').trim()),
                    review: removeEmojis(parsed.review.replace(/^["']|["']$/g, '').trim())
                };
            }
        } catch (e) {
            console.warn('[Groq AI Conversation JSON Parse Error]:', e.message);
        }
    }

    return getFallbackConversationPair(genderA, genderB, postContent);
}

// محاكاة كتابة إنسانية واقعية
async function humanType(page, text) {
    for (const char of text) {
        await page.keyboard.type(char);
        await sleep(randomBetween(45, 115));
    }
}

// إضافة حساب جديد
async function addAccountWizard(name) {
    const accountId = 'acc_' + Date.now();
    const profileFolder = path.join(PROFILES_DIR, accountId);
    if (!fs.existsSync(profileFolder)) fs.mkdirSync(profileFolder, { recursive: true });

    addLog(`🚀 جاري فتح نافذة Chrome للحساب الجديد: "${name}"...`);

    let browser;
    try {
        const puppeteer = await getPuppeteer();
        browser = await puppeteer.launch({
            executablePath: CHROME_PATH,
            userDataDir: profileFolder,
            headless: false,
            defaultViewport: null,
            args: [
                '--no-sandbox',
                '--disable-setuid-sandbox',
                '--disable-notifications',
                '--start-maximized',
                '--window-position=50,50'
            ]
        });

        const pages = await browser.pages();
        const page = pages[0] || await browser.newPage();
        await page.goto('https://www.facebook.com', { waitUntil: 'domcontentloaded' });

        const maxWaitTime = 12 * 60 * 1000;
        const startTime = Date.now();
        let loggedInUid = null;

        while (Date.now() - startTime < maxWaitTime) {
            try {
                const cookies = await page.cookies();
                const cUser = cookies.find(c => c.name === 'c_user');
                if (cUser && cUser.value) {
                    loggedInUid = cUser.value;
                    break;
                }
            } catch (e) {}
            await sleep(2000);
        }

        if (loggedInUid) {
            await sleep(3500);
            await browser.close();

            const accounts = loadAccounts();
            const newAccount = {
                id: accountId,
                name: name || 'حساب فيسبوك',
                uid: loggedInUid,
                profileFolder: profileFolder,
                createdAt: new Date().toISOString(),
                enabled: true
            };
            accounts.push(newAccount);
            saveAccounts(accounts);
            addLog(`✅ تم حفظ الحساب "${name}" بنجاح! UID: ${loggedInUid}`, 'success');
            return { success: true, account: newAccount };
        } else {
            try { await browser.close(); } catch (e) {}
            addLog(`⚠️ انتهت مهلة الانتظار أو تم إغلاق المتصفح قبل تسجيل الدخول.`, 'warning');
            return { success: false, message: 'انتهت المهلة أو تم إغلاق المتصفح دون تسجيل دخول.' };
        }
    } catch (err) {
        if (browser) try { await browser.close(); } catch (e) {}
        addLog(`❌ فشل فتح المتصفح: ${err.message}`, 'error');
        return { success: false, message: err.message };
    }
}

// فتح متصفح لحساب مسجل مسبقاً
async function openAccountBrowser(accountId) {
    const accounts = loadAccounts();
    const acc = accounts.find(a => a.id === accountId);
    if (!acc) return { success: false, message: 'الحساب غير موجود' };

    try {
        const { exec } = require('child_process');
        exec(`start "" "${CHROME_PATH}" --user-data-dir="${acc.profileFolder}" "https://www.facebook.com"`);
        addLog(`🌐 تم فتح متصفح Chrome الأصلي للحساب "${acc.name}".`);
        return { success: true };
    } catch (e) {
        return { success: false, message: e.message };
    }
}

// تبديل حالة الحساب (تفعيل/تعطيل)
function toggleAccount(accountId, enabled) {
    const accounts = loadAccounts();
    const acc = accounts.find(a => a.id === accountId);
    if (!acc) return { success: false, message: 'الحساب غير موجود' };
    acc.enabled = enabled;
    saveAccounts(accounts);
    return { success: true, account: acc };
}

// حذف حساب
function deleteAccount(accountId) {
    const accounts = loadAccounts();
    const idx = accounts.findIndex(a => a.id === accountId);
    if (idx === -1) return { success: false, message: 'الحساب غير موجود' };

    const acc = accounts[idx];
    accounts.splice(idx, 1);
    saveAccounts(accounts);

    try {
        if (fs.existsSync(acc.profileFolder)) {
            fs.rmSync(acc.profileFolder, { recursive: true, force: true });
        }
    } catch (e) {}

    addLog(`🗑️ تم حذف الحساب "${acc.name}".`);
    return { success: true };
}

// تحديث جنس الحساب (ذكر / أنثى)
function updateAccountGender(accountId, gender) {
    const accounts = loadAccounts();
    const acc = accounts.find(a => a.id === accountId || a.name === accountId);
    if (!acc) return { success: false, message: 'الحساب غير موجود' };
    acc.gender = gender === 'female' ? 'female' : 'male';
    saveAccounts(accounts);
    addLog(`🚻 تم تحديث جنس الحساب "${acc.name}" إلى ${acc.gender === 'female' ? 'أنثى 👩' : 'ذكر 👨'}.`);
    return { success: true, message: `تم تحديث جنس الحساب "${acc.name}" إلى ${acc.gender === 'female' ? 'أنثى 👩' : 'ذكر 👨'} بنجاح.`, account: acc };
}

// دالة مساعدة لتحديد جنس الحساب بدقة (تدعم كائن الحساب أو معرفه النصي)
function getAccountGender(accountOrId) {
    if (!accountOrId) return 'male';
    let account = accountOrId;
    if (typeof accountOrId === 'string') {
        const accounts = loadAccounts();
        account = accounts.find(a => a.id === accountOrId || a.name === accountOrId) || { name: accountOrId };
    }
    if (account.gender === 'female' || account.gender === 'male') return account.gender;
    if (account.fbName) {
        const g = detectGender(account.fbName).gender;
        if (g === 'female' || g === 'male') return g;
    }
    const g = detectGender(account.name).gender;
    return g === 'female' ? 'female' : 'male';
}

// تنفيذ التفاعل لمنشور واحد عبر حساب واحد
async function boostOneAccountOnPost(account, postUrl, options, commentText) {
    let browser;
    try {
        const puppeteer = await getPuppeteer();
        browser = await puppeteer.launch({
            executablePath: CHROME_PATH,
            userDataDir: account.profileFolder,
            headless: options.headless,
            defaultViewport: null,
            ignoreDefaultArgs: ['--enable-automation'],
            args: [
                '--no-sandbox',
                '--disable-setuid-sandbox',
                '--disable-notifications',
                '--no-first-run',
                '--no-default-browser-check',
                '--disable-blink-features=AutomationControlled',
                '--disable-gpu',
                '--disable-software-rasterizer',
                '--window-size=1280,900'
            ]
        });
        activeBrowser = browser;

        const pages = await browser.pages();
        const page = pages[0] || await browser.newPage();
        await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36');

        addLog(`[${account.name}] 🌐 جاري تحميل رابط المنشور...`);
        await page.goto(postUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
        await sleep(randomBetween(3500, 5000));

        // التحقق من صلاحية الجلسة قبل محاولة التفاعل
        const curUrl = page.url();
        const cookies = await page.cookies();
        const cUser = cookies.find(c => c.name === 'c_user');

        if (!cUser || !cUser.value || curUrl.includes('/login') || curUrl.includes('checkpoint') || curUrl.includes('disabled')) {
            const isCheckpoint = curUrl.includes('checkpoint');
            const status = isCheckpoint ? 'CHECKPOINT' : 'EXPIRED';
            const msg = isCheckpoint 
                ? 'الحساب يطلب تأكيد أمان أو كود تحقق (Checkpoint) 🟡' 
                : 'الجلسة منتهية، يرجى تسجيل الدخول مجدداً 🔴';
            
            addLog(`[${account.name}] ⚠️ ${msg}. تم تخطيه تلقائياً لتفادي توقف السكربت.`, 'warning');
            account.sessionStatus = status;
            account.sessionMessage = msg;
            try {
                const accs = loadAccounts();
                const idx = accs.findIndex(a => a.id === account.id);
                if (idx !== -1) {
                    accs[idx].sessionStatus = status;
                    accs[idx].sessionMessage = msg;
                    saveAccounts(accs);
                }
            } catch (e) {}
            await browser.close();
            activeBrowser = null;
            return { success: false, sessionExpired: true, sessionStatus: status, sessionMessage: msg };
        }

        // محاكاة قراءة المنشور والتمرير الخفيف نحو أزرار التفاعل
        await page.evaluate(() => window.scrollBy({ top: 600, behavior: 'smooth' }));
        await sleep(randomBetween(1500, 2500));

        let didLike = false;
        let wasAlreadyLiked = false;
        let didComment = false;
        let didShare = false;

        let reactionTypeDone = 'like';

        // 1. التفاعل (Reaction: Like 👍 أو Love ❤️ عشوائياً)
        if (options.doLike && !boosterState.isAbortRequested) {
            const requestedReaction = options.reactionType || (Math.random() < 0.45 ? 'love' : 'like');
            const reactionName = requestedReaction === 'love' ? 'أحببته (Love ❤️)' : 'إعجاب (Like 👍)';
            addLog(`[${account.name}] 🎯 جاري فحص والتفاعل بـ [${reactionName}]...`);

            const btnInfo = await page.evaluate(() => {
                function getPostContainer() {
                    const dialogs = Array.from(document.querySelectorAll('div[role="dialog"]'));
                    for (let i = dialogs.length - 1; i >= 0; i--) {
                        const d = dialogs[i];
                        const r = d.getBoundingClientRect();
                        const aria = (d.getAttribute('aria-label') || '').toLowerCase();
                        if (aria.includes('إشعار') || aria.includes('notif') || aria.includes('messenger') || aria.includes('chat')) continue;
                        if (r.width > 250 && r.height > 250) return d;
                    }
                    return document.querySelector('div[role="main"]') || document.body;
                }

                const container = getPostContainer();
                const buttons = Array.from(container.querySelectorAll('div[role="button"], span[role="button"]'));
                for (const b of buttons) {
                    const r = b.getBoundingClientRect();
                    if (r.width < 40 || r.height < 25) continue;
                    const aria = (b.getAttribute('aria-label') || '').trim();
                    const text = (b.innerText || '').trim();

                    const isAlreadyLiked = 
                        aria.includes('إزالة') || aria.includes('إلغاء') || aria.toLowerCase().includes('unlike') || 
                        aria.toLowerCase().includes('remove') || aria.includes('أعجبك') || aria.includes('أحببته') ||
                        aria.toLowerCase().includes('love') || aria.toLowerCase().includes('reaction');
                    if (isAlreadyLiked) {
                        return { alreadyLiked: true, aria, text };
                    }

                    const isLikeBtn = 
                        aria.includes('التفاعل') || aria.includes('أعجبني') || aria === 'إعجاب' ||
                        text === 'أعجبني' || text.toLowerCase() === 'like' ||
                        aria.toLowerCase().includes('like') || aria.toLowerCase().includes('react');

                    if (isLikeBtn) {
                        b.scrollIntoView({ behavior: 'instant', block: 'center' });
                        const rect = b.getBoundingClientRect();
                        return { 
                            found: true, 
                            x: rect.left + rect.width / 2, 
                            y: rect.top + rect.height / 2 
                        };
                    }
                }
                return { notFound: true };
            });

            if (btnInfo?.alreadyLiked) {
                wasAlreadyLiked = true;
                addLog(`[${account.name}] ℹ️ تم التفاعل مع المنشور مسبقاً بهذا الحساب.`);
            } else if (btnInfo?.found) {
                let reactedSuccessfully = false;

                if (requestedReaction === 'love') {
                    // تحريك مؤشر الفأرة فوق زر الإعجاب وإرسال أحداث hover لإظهار شريط التفاعلات
                    await page.mouse.move(btnInfo.x, btnInfo.y);
                    await page.evaluate((pos) => {
                        const el = document.elementFromPoint(pos.x, pos.y);
                        if (el) {
                            el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, cancelable: true }));
                            el.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true, cancelable: true }));
                        }
                    }, btnInfo);
                    await sleep(1500);

                    // البحث عن أيقونة تفاعل أحببته (Love)
                    const loveCoords = await page.evaluate(() => {
                        const selectors = [
                            'div[role="toolbar"] [aria-label]',
                            'div[aria-label*="تفاعلات"] [aria-label]',
                            'div[aria-label*="Reactions"] [aria-label]',
                            'div[aria-label="أحببته"]',
                            'div[aria-label="Love"]',
                            'span[aria-label="أحببته"]',
                            'span[aria-label="Love"]'
                        ];
                        const candidates = Array.from(document.querySelectorAll(selectors.join(', ')));
                        for (const el of candidates) {
                            const aria = (el.getAttribute('aria-label') || '').trim();
                            if (aria === 'أحببته' || aria.toLowerCase() === 'love' || aria.startsWith('أحببته')) {
                                const r = el.getBoundingClientRect();
                                if (r.width > 10 && r.height > 10) {
                                    return { found: true, x: r.left + r.width / 2, y: r.top + r.height / 2 };
                                }
                            }
                        }
                        const fallback = document.querySelector('[aria-label="أحببته"], [aria-label="Love"]');
                        if (fallback) {
                            const r = fallback.getBoundingClientRect();
                            if (r.width > 10 && r.height > 10) {
                                return { found: true, x: r.left + r.width / 2, y: r.top + r.height / 2 };
                            }
                        }
                        return { found: false };
                    });

                    if (loveCoords?.found) {
                        await page.mouse.move(loveCoords.x, loveCoords.y);
                        await sleep(250);
                        await page.mouse.click(loveCoords.x, loveCoords.y);
                        reactedSuccessfully = true;
                        reactionTypeDone = 'love';
                        addLog(`[${account.name}] ❤️ تم اختيار والضغط على تفاعل "أحببته" (Love) بنجاح!`, 'success');
                    } else {
                        // في حال تعذر ظهور شريط التفاعلات، النقر المباشر على زر الإعجاب
                        await page.mouse.click(btnInfo.x, btnInfo.y);
                        reactedSuccessfully = true;
                        reactionTypeDone = 'like';
                        addLog(`[${account.name}] 👍 لم يظهر شريط التفاعلات، تم الضغط كإعجاب (Like) بنجاح!`, 'success');
                    }
                } else {
                    // إعجاب عادي (Like)
                    await page.mouse.click(btnInfo.x, btnInfo.y);
                    reactedSuccessfully = true;
                    reactionTypeDone = 'like';
                    addLog(`[${account.name}] 👍 تم الضغط على زر الإعجاب (Like) بنجاح!`, 'success');
                }

                if (reactedSuccessfully) {
                    didLike = true;
                    await sleep(2000);
                }
            } else {
                addLog(`[${account.name}] ⚠️ تعذر تحديد زر التفاعل على المنشور.`, 'warning');
            }
            await sleep(randomBetween(2000, 3500));
        }

        // 2. التعليق (Comment or Nested Reply in Thread)
        if (options.doComment && commentText && !boosterState.isAbortRequested) {
            commentText = removeEmojis(commentText);
            let isNestedReplyDone = false;

            // إذا كان هذا الحساب يقوم بدور الرد التفاعلي على تعليق حساب آخر في نفس الخيط (Thread Mode)
            if (options.replyToSnippet) {
                addLog(`[${account.name}] 🎭 [محادثة تفاعلية] البحث عن استفسار العميل للرد عليه مباشرة في نفس الخيط...`);
                try {
                    // التمرير لرؤية قسم التعليقات جيداً
                    await page.evaluate(() => window.scrollBy({ top: 400, behavior: 'instant' }));
                    await sleep(1500);

                    const replyCoords = await page.evaluate((targetSnippet) => {
                        function getPostContainer() {
                            const dialogs = Array.from(document.querySelectorAll('div[role="dialog"]'));
                            for (let i = dialogs.length - 1; i >= 0; i--) {
                                const d = dialogs[i];
                                const r = d.getBoundingClientRect();
                                const aria = (d.getAttribute('aria-label') || '').toLowerCase();
                                if (aria.includes('إشعار') || aria.includes('notif') || aria.includes('messenger') || aria.includes('chat')) continue;
                                if (r.width > 250 && r.height > 250) return d;
                            }
                            return document.querySelector('div[role="main"]') || document.body;
                        }

                        const container = getPostContainer();
                        const snippet = (targetSnippet || '').substring(0, 25).trim();

                        // البحث عن عنصر التعليق المطابق للنص تحديداً
                        const allNodes = Array.from(container.querySelectorAll('div[dir="auto"], span[dir="auto"], div[role="article"]'));
                        let matchedEl = null;
                        if (snippet) {
                            matchedEl = allNodes.find(el => (el.innerText || '').includes(snippet));
                        }

                        // إذا لم يتم العثور على التعليق المطابق، لا نضغط على رد في أي تعليق عشوائي آخر!
                        if (!matchedEl) {
                            return { found: false, reason: 'snippet_not_matched' };
                        }

                        const searchScope = matchedEl.closest('div[role="article"]') || matchedEl.parentElement?.parentElement || matchedEl.parentElement;
                        if (!searchScope) return { found: false };

                        // البحث عن زر "رد" أو "Reply" الخاص بهذا التعليق المطابق فقط
                        const buttons = Array.from(searchScope.querySelectorAll('div[role="button"], span[role="button"], span, div'));
                        const replyBtn = buttons.find(b => {
                            const txt = (b.innerText || '').trim().toLowerCase();
                            const aria = (b.getAttribute('aria-label') || '').trim().toLowerCase();
                            return (txt === 'رد' || txt === 'reply' || aria.includes('رد على') || aria.includes('reply to')) && b.children.length === 0;
                        });

                        if (replyBtn) {
                            const clickable = replyBtn.closest('div[role="button"]') || replyBtn;
                            clickable.scrollIntoView({ behavior: 'instant', block: 'center' });
                            const r = clickable.getBoundingClientRect();
                            if (r.width > 0 && r.height > 0) {
                                return { found: true, x: r.left + r.width / 2, y: r.top + r.height / 2 };
                            }
                        }
                        return { found: false };
                    }, options.replyToSnippet);

                    if (replyCoords && replyCoords.found) {
                        await page.mouse.click(replyCoords.x, replyCoords.y);
                        await sleep(1500);

                        // البحث عن صندوق الرد الفرعي المتفرع
                        let replyInput = await page.$('div[role="dialog"] div[role="textbox"][contenteditable="true"]:focus, div[role="textbox"][contenteditable="true"]:focus, div[role="textbox"][contenteditable="true"]');
                        if (replyInput) {
                            await replyInput.click();
                            await sleep(500);
                            await humanType(page, commentText);
                            await sleep(randomBetween(1200, 2000));
                            await page.keyboard.press('Enter');
                            didComment = true;
                            isNestedReplyDone = true;
                            addLog(`[${account.name}] 🎭 ✅ تم نشر الرد التفاعلي بنجاح تحت استفسار العميل مباشرة!`, 'success');
                            await sleep(3500);
                        }
                    }
                } catch (repErr) {
                    addLog(`[${account.name}] ℹ️ تعذر الرد الفرعي داخل الخيط، جاري النشر كتعليق رئيسي...`, 'info');
                }
            }

            // إذا لم يكن رداً فرعياً أو تعذر النقر على "رد"، ننشره في صندوق التعليقات العام
            if (!isNestedReplyDone) {
                addLog(`[${account.name}] 💬 كتابة تعليق: "${commentText}"...`);
                let commentBox = await page.$('div[role="dialog"] div[role="textbox"][contenteditable="true"], div[role="main"] div[role="textbox"][contenteditable="true"], div[role="textbox"][contenteditable="true"]');
                
                if (!commentBox) {
                    // الضغط على زر "كتابة تعليق" بشريط المنشور لإظهار صندوق التعليق
                    await page.evaluate(() => {
                        function getPostContainer() {
                            const dialogs = Array.from(document.querySelectorAll('div[role="dialog"]'));
                            for (let i = dialogs.length - 1; i >= 0; i--) {
                                const d = dialogs[i];
                                const r = d.getBoundingClientRect();
                                const aria = (d.getAttribute('aria-label') || '').toLowerCase();
                                if (aria.includes('إشعار') || aria.includes('notif') || aria.includes('messenger') || aria.includes('chat')) continue;
                                if (r.width > 250 && r.height > 250) return d;
                            }
                            return document.querySelector('div[role="main"]') || document.body;
                        }
                        const container = getPostContainer();
                        const buttons = Array.from(container.querySelectorAll('div[role="button"], span[role="button"]'));
                        for (const b of buttons) {
                            const r = b.getBoundingClientRect();
                            if (r.width < 40 || r.height < 25) continue;
                            const label = (b.getAttribute('aria-label') || '').trim().toLowerCase();
                            const text = (b.innerText || '').trim().toLowerCase();
                            if (label.includes('كتابة تعليق') || label.includes('comment') || label.includes('تعليق') || text === 'comment' || text === 'تعليق') {
                                b.scrollIntoView({ behavior: 'instant', block: 'center' });
                                b.click();
                                break;
                            }
                        }
                    });
                    await sleep(2000);
                    commentBox = await page.$('div[role="dialog"] div[role="textbox"][contenteditable="true"], div[role="main"] div[role="textbox"][contenteditable="true"], div[role="textbox"][contenteditable="true"]');
                }

                if (commentBox) {
                    await commentBox.click();
                    await sleep(700);
                    await humanType(page, commentText);
                    await sleep(randomBetween(1200, 2000));
                    await page.keyboard.press('Enter');
                    didComment = true;
                    addLog(`[${account.name}] ✅ تم نشر التعليق بنجاح!`, 'success');
                    await sleep(3500);
                } else {
                    addLog(`[${account.name}] ⚠️ تعذر العثور على صندوق التعليق.`, 'warning');
                }
            }
        }

        // 3. المشاركة (Share)
        if (options.doShare && !boosterState.isAbortRequested) {
            addLog(`[${account.name}] 🔄 جاري عمل مشاركة (Share)...`);
            const shareClicked = await page.evaluate(() => {
                function getPostContainer() {
                    const dialogs = Array.from(document.querySelectorAll('div[role="dialog"]'));
                    for (let i = dialogs.length - 1; i >= 0; i--) {
                        const d = dialogs[i];
                        const r = d.getBoundingClientRect();
                        const aria = (d.getAttribute('aria-label') || '').toLowerCase();
                        if (aria.includes('إشعار') || aria.includes('notif') || aria.includes('messenger') || aria.includes('chat')) continue;
                        if (r.width > 250 && r.height > 250) return d;
                    }
                    return document.querySelector('div[role="main"]') || document.body;
                }

                const container = getPostContainer();
                const buttons = Array.from(container.querySelectorAll('div[role="button"], span[role="button"]'));
                for (const b of buttons) {
                    const r = b.getBoundingClientRect();
                    if (r.width < 40 || r.height < 25) continue;
                    const aria = (b.getAttribute('aria-label') || '').trim();
                    const text = (b.innerText || '').trim();

                    const isShare = 
                        aria.includes('شارك') || aria.includes('مشاركة') ||
                        aria.toLowerCase().includes('share') || text.toLowerCase() === 'share' ||
                        aria.toLowerCase().includes('send this to friends');

                    if (isShare) {
                        b.scrollIntoView({ behavior: 'instant', block: 'center' });
                        b.focus();
                        b.click();
                        return true;
                    }
                }
                return false;
            });

            if (shareClicked) {
                await sleep(2500);
                const shareSubmitted = await page.evaluate(() => {
                    const buttons = Array.from(document.querySelectorAll('div[role="button"], div[role="menuitem"], span[role="button"]'));
                    for (const b of buttons) {
                        const aria = (b.getAttribute('aria-label') || '').trim();
                        const text = (b.innerText || '').trim();

                        const isShareNow = 
                            aria === 'مشاركة الآن' || aria.startsWith('مشاركة الآن') ||
                            text === 'مشاركة الآن' || text.startsWith('مشاركة الآن') ||
                            aria === 'المشاركة الآن' || text === 'المشاركة الآن' ||
                            aria.toLowerCase().startsWith('share now') || text.toLowerCase().startsWith('share now') ||
                            aria.toLowerCase().includes('share to feed') || text.toLowerCase().includes('share to feed');

                        if (isShareNow) {
                            b.scrollIntoView({ behavior: 'instant', block: 'center' });
                            b.focus();
                            b.click();
                            return true;
                        }
                    }
                    return false;
                });
                if (shareSubmitted) {
                    didShare = true;
                    addLog(`[${account.name}] ✅ تم الضغط على "مشاركة الآن" ونشر المشاركة بنجاح!`, 'success');
                } else {
                    addLog(`[${account.name}] ⚠️ تم فتح قائمة المشاركة ولكن لم يتم العثور على زر "مشاركة الآن".`, 'warning');
                }
                await sleep(3000);
            } else {
                addLog(`[${account.name}] ⚠️ تعذر العثور على زر المشاركة في المنشور.`, 'warning');
            }
        }

        await sleep(1500);
        await browser.close();
        activeBrowser = null;
        
        const anyTaskCompleted = didLike || wasAlreadyLiked || didComment || didShare || (!options.doLike && !options.doComment && !options.doShare);
        return {
            success: anyTaskCompleted,
            didLike,
            reaction: reactionTypeDone,
            wasAlreadyLiked,
            didComment,
            didShare,
            commentText: didComment ? commentText : ''
        };
    } catch (e) {
        if (browser) try { await browser.close(); } catch (err) {}
        activeBrowser = null;
        addLog(`[${account.name}] ❌ خطأ: ${e.message}`, 'error');
        return { success: false, sessionExpired: false, error: e.message };
    }
}

function cleanPostUrl(u) {
    if (!u) return '';
    let str = String(u).trim();
    if (str.includes('/posts/') || str.includes('/permalink/')) {
        str = str.split('?')[0];
    }
    return str;
}

// استخراج الروابط كقائمة
function parseUrlsList(input) {
    if (!input) return [];
    const rawList = Array.isArray(input) ? input : String(input).split(/[\n,]+/);
    return rawList
        .map(u => cleanPostUrl(u))
        .filter(u => u.length > 5 && u.includes('facebook.com'));
}

// تشغيل دورة المعزز (تدعم منشوراً واحداً أو روابط متعددة)
async function startBoosterCycle({ 
    postUrls = [], 
    postUrl = '', 
    postContent = '', 
    useGroqAi = true, 
    doLike = true, 
    doComment = true, 
    doShare = true, 
    randomizeTasks = true,
    conversationThreads = true,
    isHeadless = false 
}) {
    if (boosterState.isRunning) {
        return { success: false, message: 'هناك عملية تفاعل جارية بالفعل حالياً.' };
    }

    const allUrls = parseUrlsList(postUrls.length > 0 ? postUrls : postUrl);
    if (allUrls.length === 0) {
        return { success: false, message: 'يرجى تقديم رابط واحد صالح على الأقل لمنشور فيسبوك.' };
    }

    const initialAccounts = loadAccounts().filter(a => a.enabled !== false);
    if (initialAccounts.length === 0) {
        return { success: false, message: 'لا توجد حسابات مفعّلة في النظام. أضف حسابات أولاً.' };
    }

    const manualComments = loadComments();

    boosterState.isRunning = true;
    boosterState.isAbortRequested = false;
    boosterState.totalPosts = allUrls.length;
    boosterState.currentPostIndex = 0;
    boosterState.totalAccounts = initialAccounts.length;
    boosterState.currentAccountIndex = 0;
    boosterState.statusText = 'جاري بدء العملية...';

    addLog(`🚀 بدأت عملية تعزيز التفاعل على ${allUrls.length} منشور عبر ${initialAccounts.length} حساب`);
    if (randomizeTasks) {
        addLog(`🎲 ميزة التوزيع العشوائي للمهام مفعّلة: كل حساب سينفذ تشكيلة مهام مختلفة (إعجاب/تعليق/مشاركة) بنسب عشوائية واقعية.`);
    }
    if (conversationThreads) {
        addLog(`🎭 ميزة الخيوط التفاعلية مفعّلة: حساب (أ) يطرح استفساراً بيعياً وحساب (ب) يرد بتجربة عميل إيجابية.`);
    }

    // تشغيل غير متزامن
    (async () => {
        for (let pIdx = 0; pIdx < allUrls.length; pIdx++) {
            if (boosterState.isAbortRequested) break;

            const currentUrl = allUrls[pIdx];
            boosterState.currentPostUrl = currentUrl;
            boosterState.currentPostIndex = pIdx + 1;
            addLog(`\n📌 المنشور [${pIdx + 1}/${allUrls.length}]: ${currentUrl}`);

            // مجموعة لضمان عدم تكرار أي تعليق نهائياً بين الحسابات على نفس المنشور
            const usedCommentsThisPost = new Set();

            // مزامنة فورية للحسابات من القرص قبل كل منشور
            const activeAccounts = loadAccounts().filter(a => a.enabled !== false);
            boosterState.totalAccounts = activeAccounts.length;

            // خلط ترتيب الحسابات عشوائياً لكل منشور لكسر أي نمط تكراري
            const postAccounts = randomizeTasks 
                ? [...activeAccounts].sort(() => Math.random() - 0.5) 
                : activeAccounts;

            let postSuccessCount = 0;

            // تحديد عدد التعليقات المستهدفة للمنشور بدقة (من 1 إلى 3 تعليقات فقط وفق طلب العميل)
            let targetCommentCount = 0;
            if (doComment && postAccounts.length > 0) {
                targetCommentCount = Math.min(postAccounts.length, randomBetween(1, 3));
            }

            // جلب كابشن المنشور الفعلي وتحليله عبر Groq (openai/gpt-oss-120b) لربط التعليقات بموضوع البوست بدقة
            let resolvedCaption = postContent;
            let topicAnalysis = null;
            if (targetCommentCount > 0) {
                resolvedCaption = await resolveCaptionForPost(currentUrl, postContent, postAccounts[0], isHeadless);
                if (useGroqAi && resolvedCaption) {
                    addLog('🧠 جاري تحليل كابشن المنشور عبر Groq (openai/gpt-oss-120b) لربط التعليقات بموضوع المنشور...');
                    topicAnalysis = await analyzePostTopicWithGroq(resolvedCaption);
                }
            }

            // إعداد خيط المحادثة التفاعلية إذا كان عدد التعليقات 2 أو أكثر مع مراعاة جنس الحسابين
            let conversationPair = null;
            let lastQuestionSnippet = '';
            if (conversationThreads && targetCommentCount >= 2 && postAccounts.length >= 2) {
                const g0 = getAccountGender(postAccounts[0]);
                const g1 = getAccountGender(postAccounts[1]);
                if (useGroqAi) {
                    addLog(`🎭 جاري استدعاء Groq AI (openai/gpt-oss-120b) لتوليد محادثة مرتبطة بموضوع الكابشن (أ: ${g0 === 'female' ? 'أنثى 👩' : 'ذكر 👨'} + ب: ${g1 === 'female' ? 'أنثى 👩' : 'ذكر 👨'})...`);
                    conversationPair = await generateGroqConversationPair(resolvedCaption, g0, g1, topicAnalysis);
                }
                if (!conversationPair) {
                    conversationPair = getFallbackConversationPair(g0, g1, resolvedCaption);
                }
                addLog(`🎭 تم تجهيز الخيط التفاعلي المرتبط بالموضوع:\n   👤 [حساب أ - ${g0 === 'female' ? 'أنثى 👩' : 'ذكر 👨'}]: "${conversationPair.question}"\n   👤 [حساب ب - ${g1 === 'female' ? 'أنثى 👩' : 'ذكر 👨'}]: "${conversationPair.review}"`);
            }

            await notifyTelegram(
                `🚀 <b>بدء تعزيز المنشور بالحسابات المتعددة!</b>\n` +
                `━━━━━━━━━━━━━━━━━━━━\n` +
                `🔗 <b>رابط المنشور:</b> <a href="${currentUrl}">اضغط هنا لفتح المنشور</a>\n` +
                `👥 <b>عدد الحسابات:</b> ${postAccounts.length} حساب (${postAccounts.map(a => a.name).join(', ')})\n` +
                `💬 <b>التعليقات المجدولة:</b> ${targetCommentCount} تعليق (بين 1 إلى 3 تعليقات)\n` +
                `🎭 <b>المحادثة التفاعلية:</b> ${conversationPair ? 'مفعّلة (استفسار + تزكية مطابقة للجنس)' : (targetCommentCount > 0 ? 'تعليقات فردية ذكية' : 'بدون تعليقات')}\n` +
                `🎲 <b>باقي الحسابات:</b> مشاركات وإعجابات عشوائية بفواصل زمنية أمنية`
            );

            for (let aIdx = 0; aIdx < postAccounts.length; aIdx++) {
                if (boosterState.isAbortRequested) {
                    addLog('🛑 تم استلام أمر إيقاف التفاعل.', 'warning');
                    break;
                }

                const acc = postAccounts[aIdx];
                const accGender = getAccountGender(acc);
                boosterState.currentAccountIndex = aIdx + 1;
                boosterState.currentAccountName = acc.name;
                boosterState.statusText = `المنشور (${pIdx + 1}/${allUrls.length}) | حساب (${aIdx + 1}/${postAccounts.length}): ${acc.name} [${accGender === 'female' ? 'أنثى 👩' : 'ذكر 👨'}]`;

                let accountDoLike = false;
                let accountDoComment = false;
                let accountDoShare = false;
                let accountReplyToSnippet = '';
                let commentText = '';

                // الفرز الذكي للمهام وفق طلب العميل:
                // 1 إلى 3 حسابات فقط مخصصة للتعليقات، وباقي الحسابات مشاركة وإعجابات عشوائياً
                if (aIdx < targetCommentCount) {
                    accountDoComment = true;
                    // الحسابات المعلقة تتفاعل بإعجاب بنسبة واقعية مرتفعة (~90%)
                    accountDoLike = doLike ? (Math.random() < 0.90) : false;
                    accountDoShare = doShare ? (Math.random() < 0.40) : false;

                    if (conversationPair && aIdx === 0) {
                        commentText = conversationPair.question;
                        lastQuestionSnippet = conversationPair.question;
                        accountReplyToSnippet = '';
                        addLog(`[${acc.name}] 🎭 [حساب أ - ${accGender === 'female' ? 'أنثى 👩' : 'ذكر 👨'}]: استفسار بيعي جذاب: "${commentText}"`);
                    } else if (conversationPair && aIdx === 1) {
                        commentText = conversationPair.review;
                        accountReplyToSnippet = lastQuestionSnippet || conversationPair.question;
                        addLog(`[${acc.name}] 🎭 [حساب ب - ${accGender === 'female' ? 'أنثى 👩' : 'ذكر 👨'}]: رد بتزكية إيجابية تحت استفسار أ مباشرة: "${commentText}"`);
                    } else {
                        // التعليق الثالث (أو التعليق الفردي في حال تعليق واحد فقط)
                        if (useGroqAi) {
                            addLog(`[${acc.name}] 🤖 استدعاء Groq AI (openai/gpt-oss-120b) لتوليد تعليق مرتبط بالكابشن (${accGender === 'female' ? 'بصيغة المؤنث 👩' : 'بصيغة المذكر 👨'})...`);
                            let candidate = await generateGroqComment(resolvedCaption, aIdx, accGender, topicAnalysis, Array.from(usedCommentsThisPost));
                            if (candidate && !usedCommentsThisPost.has(candidate)) {
                                commentText = candidate;
                            } else if (candidate) {
                                candidate = await generateGroqComment(resolvedCaption, aIdx + 5, accGender, topicAnalysis, Array.from(usedCommentsThisPost));
                                if (candidate && !usedCommentsThisPost.has(candidate)) {
                                    commentText = candidate;
                                }
                            }
                        }

                        if (!commentText) {
                            const bucket = detectTopicFallbackBucket(resolvedCaption);
                            if (bucket) {
                                const bList = accGender === 'female' ? bucket.femaleComments : bucket.maleComments;
                                const unusedBucket = bList.find(c => !usedCommentsThisPost.has(c));
                                if (unusedBucket) commentText = unusedBucket;
                            }
                        }

                        if (!commentText) {
                            const availableManual = manualComments.filter(c => !usedCommentsThisPost.has(c));
                            if (availableManual.length > 0) {
                                const pickIdx = Math.floor(Math.random() * availableManual.length);
                                commentText = availableManual[pickIdx];
                            } else {
                                const femaleVariations = ['فكرة المنشور واضحة ومهمة جداً لأي صاحب نشاط عايز يطور شغله', 'التفاصيل دي فعلاً بتفرق مع أي بيزنس عايز يوصل لعملاء أكتر'];
                                const maleVariations = ['الكلام في البوست ده في الصميم ومهم جداً لأي صاحب مشروع', 'النقط اللي في المنشور دي فعلاً بتفرق جداً في نتائج أي نشاط'];
                                const list = accGender === 'female' ? femaleVariations : maleVariations;
                                commentText = list[aIdx % list.length];
                            }
                        }
                        addLog(`[${acc.name}] 💬 [تعليق مستقل - ${accGender === 'female' ? 'أنثى 👩' : 'ذكر 👨'}]: "${commentText}"`);
                    }
                } else {
                    // باقي الحسابات: مشاركة وإعجابات بشكل عشوائي بدون أي تعليق
                    accountDoComment = false;
                    accountDoLike = doLike ? (Math.random() < 0.85) : false;
                    accountDoShare = doShare ? (Math.random() < 0.60) : false;

                    // 🛡️ صمام أمان قاطع: لا يمكن إسناد 0 مهام لأي حساب حتى لا تظهر مهمة [تصفح] وتفشل العملية!
                    if (!accountDoLike && !accountDoShare) {
                        if (doLike && doShare) {
                            if (Math.random() < 0.60) accountDoLike = true;
                            else accountDoShare = true;
                        } else if (doLike) {
                            accountDoLike = true;
                        } else if (doShare) {
                            accountDoShare = true;
                        }
                    }
                }

                if (commentText) {
                    commentText = removeEmojis(commentText);
                    usedCommentsThisPost.add(commentText);
                }

                const assignedTasksSummary = [];
                if (accountDoLike) assignedTasksSummary.push('👍 إعجاب');
                if (accountDoComment) {
                    if (conversationPair && aIdx === 0) assignedTasksSummary.push('🎭 استفسار بيعي (أ)');
                    else if (conversationPair && aIdx === 1) assignedTasksSummary.push('🎭 رد بتزكية إيجابية (ب)');
                    else assignedTasksSummary.push('💬 تعليق');
                }
                if (accountDoShare) assignedTasksSummary.push('🔄 مشاركة');

                addLog(`[${acc.name}] 🎯 مهام الحساب في هذا المنشور: [${assignedTasksSummary.join(' + ')}]`);

                // إشعار بدء تنفيذ مهام الحساب
                await notifyTelegram(
                    `⏳ <b>جاري تفاعل الحساب:</b> 👤 <b>${acc.name}</b> (${aIdx + 1}/${postAccounts.length}) [${accGender === 'female' ? '👩 أنثى' : '👨 ذكر'}]\n` +
                    `🎯 <b>المهام المجدولة:</b> [${assignedTasksSummary.join(' + ')}]`
                );

                // اختيار نوع التفاعل عشوائياً بين أحببته (Love ❤️) وإعجاب (Like 👍)
                let reactionType = 'like';
                if (accountDoLike) {
                    // توزيع عشوائي متوازن: ~45% احتمال أحببته (Love ❤️) و ~55% احتمال إعجاب (Like 👍)
                    reactionType = Math.random() < 0.45 ? 'love' : 'like';
                }

                const boostRes = await boostOneAccountOnPost(acc, currentUrl, {
                    doLike: accountDoLike,
                    reactionType: reactionType,
                    doComment: accountDoComment,
                    doShare: accountDoShare,
                    headless: isHeadless ? 'new' : false,
                    replyToSnippet: accountReplyToSnippet
                }, commentText);

                if (boostRes && boostRes.success) {
                    postSuccessCount++;
                    const executedTasks = [];
                    if (boostRes.didLike) {
                        executedTasks.push(boostRes.reaction === 'love' ? '❤️ أحببته (Love)' : '👍 إعجاب (Like)');
                    } else if (boostRes.wasAlreadyLiked) {
                        executedTasks.push('👍 تم التفاعل مسبقاً');
                    }
                    if (boostRes.didComment) {
                        if (conversationPair && aIdx === 0) executedTasks.push('🎭 استفسار بيعي (حساب أ)');
                        else if (conversationPair && aIdx === 1) executedTasks.push('🎭 رد بتزكية إيجابية (حساب ب)');
                        else executedTasks.push('💬 تعليق');
                    }
                    if (boostRes.didShare) executedTasks.push('🔄 مشاركة');

                    await notifyTelegram(
                        `✅ <b>تفاعل الحساب بنجاح!</b>\n` +
                        `━━━━━━━━━━━━━━━━━━━━\n` +
                        `👤 <b>الحساب:</b> <b>${acc.name}</b> (${aIdx + 1}/${postAccounts.length})\n` +
                        `🎯 <b>العمليات المنفذة:</b> ${executedTasks.length > 0 ? executedTasks.join(' + ') : 'تصفح المنشور'}\n` +
                        (boostRes.commentText ? `💬 <b>التعليق المكتوب:</b> <i>"${boostRes.commentText}"</i>\n` : '') +
                        (conversationPair && aIdx === 0 ? `💡 <i>تم طرح الاستفسار وفي انتظار رد الحساب التفاعلي والصفحة...</i>\n` : '') +
                        (conversationPair && aIdx === 1 ? `⭐ <i>تم الرد بتجربة إيجابية لدعم المصداقية الاجتماعية بنجاح!</i>\n` : '') +
                        `📊 <b>الحالة:</b> الحساب يعمل بكفاءة 🟢`
                    );
                } else if (boostRes && boostRes.sessionExpired) {
                    await notifyTelegram(
                        `⚠️ <b>تنبيه لحساب:</b> 👤 <b>${acc.name}</b> (${aIdx + 1}/${postAccounts.length})\n` +
                        `━━━━━━━━━━━━━━━━━━━━\n` +
                        `🔒 <b>الحالة:</b> ${boostRes.sessionMessage || 'الجلسة تحتاج تسجيل دخول مجدداً'}\n` +
                        `⏭️ <i>تم تخطي الحساب والمتابعة تلقائياً للحساب التالي.</i>`
                    );
                } else {
                    await notifyTelegram(
                        `⚠️ <b>تعذر تفاعل الحساب:</b> 👤 <b>${acc.name}</b> (${aIdx + 1}/${postAccounts.length})\n` +
                        `━━━━━━━━━━━━━━━━━━━━\n` +
                        `❌ <b>الخطأ:</b> ${boostRes?.error || 'تعذر استكمال العملية'}`
                    );
                }

                // تأخير أمان بين كل حساب والآخر
                if (aIdx < postAccounts.length - 1 && !boosterState.isAbortRequested) {
                    const waitSec = randomBetween(25, 42);
                    boosterState.statusText = `⏱️ انتظار أمان (${waitSec} ثانية) قبل الحساب التالي...`;
                    addLog(`⏱️ انتظار أمان ${waitSec} ثانية لتفادي كشف السلوك الآلي...`);
                    await sleep(waitSec * 1000);
                }
            }

            await notifyTelegram(
                `🏁 <b>اكتمل تعزيز المنشور بنجاح تام!</b>\n` +
                `━━━━━━━━━━━━━━━━━━━━\n` +
                `🎉 <b>عدد الحسابات المتفاعلة:</b> ${postSuccessCount} من أصل ${postAccounts.length}\n` +
                `🔗 <a href="${currentUrl}">عرض المنشور على فيسبوك</a>`
            );

            // تأخير إضافي بين المنشورات إذا كان هناك أكثر من منشور
            if (pIdx < allUrls.length - 1 && !boosterState.isAbortRequested) {
                const postWait = randomBetween(40, 70);
                addLog(`⏸️ استراحة أمان ${postWait} ثانية قبل الانتقال للمنشور التالي...`);
                await sleep(postWait * 1000);
            }
        }

        boosterState.isRunning = false;
        boosterState.isAbortRequested = false;
        boosterState.statusText = 'اكتملت جميع المهام بنجاح!';
        addLog('🏁 اكتمل تعزيز جميع المنشورات والحسابات بنجاح!', 'success');
    })().catch(err => {
        boosterState.isRunning = false;
        boosterState.statusText = 'حدث خطأ غير متوقع';
        addLog(`❌ خطأ عام: ${err.message}`, 'error');
    });

    return { success: true, message: `بدأت عملية التفاعل على ${allUrls.length} منشور في الخلفية بنجاح.` };
}

// إيقاف التعزيز
function stopBoosterCycle() {
    if (!boosterState.isRunning) {
        return { success: false, message: 'لا توجد عملية تعزيز قيد التشغيل حالياً.' };
    }
    boosterState.isAbortRequested = true;
    boosterState.statusText = 'جاري الإيقاف فوراً...';
    if (activeBrowser) {
        try { activeBrowser.close(); } catch (e) {}
    }
    addLog('🛑 تم استلام أمر إيقاف العملية.', 'warning');
    return { success: true };
}

function getBoosterStatus() {
    return {
        ...boosterState,
        accounts: loadAccounts(),
        comments: loadComments(),
        config: loadBoosterConfig()
    };
}

// فحص صلاحية جلسة حساب واحد
async function checkAccountSession(account) {
    let browser;
    try {
        const puppeteer = await getPuppeteer();
        browser = await puppeteer.launch({
            executablePath: CHROME_PATH,
            userDataDir: account.profileFolder,
            headless: 'new',
            args: [
                '--no-sandbox',
                '--disable-setuid-sandbox',
                '--disable-notifications',
                '--window-size=1280,800'
            ]
        });
        const pages = await browser.pages();
        const page = pages[0] || await browser.newPage();
        await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36');

        await page.goto('https://www.facebook.com', { waitUntil: 'domcontentloaded', timeout: 25000 });
        await sleep(2500);

        const curUrl = page.url();
        const cookies = await page.cookies();
        const cUser = cookies.find(c => c.name === 'c_user');

        let status = 'ACTIVE';
        let message = 'الجلسة نشطة ومتصل بنجاح 🟢';

        if (curUrl.includes('checkpoint') || curUrl.includes('disabled') || curUrl.includes('two_step_verification')) {
            status = 'CHECKPOINT';
            message = 'يتطلب تأكيد أمان أو كود تحقق من فيسبوك 🟡';
        } else if (!cUser || !cUser.value || curUrl.includes('/login')) {
            status = 'EXPIRED';
            message = 'الجلسة منتهية، يرجى تسجيل الدخول مجدداً 🔴';
        }

        await browser.close();
        return { accountId: account.id, status, message, lastCheckedAt: new Date().toISOString() };
    } catch (e) {
        if (browser) try { await browser.close(); } catch (err) {}
        return { accountId: account.id, status: 'ERROR', message: `تعذر الفحص: ${e.message}`, lastCheckedAt: new Date().toISOString() };
    }
}

// فحص صلاحية جميع الحسابات
async function checkAllAccountsHealth() {
    const accounts = loadAccounts();
    if (accounts.length === 0) {
        return { success: false, message: 'لا توجد حسابات مسجلة لفحصها.' };
    }

    addLog(`🩺 بدء فحص صلاحية جلسات ${accounts.length} حساب...`);
    const results = [];

    for (let i = 0; i < accounts.length; i++) {
        const acc = accounts[i];
        addLog(`[${i + 1}/${accounts.length}] ⏳ فحص الحساب: "${acc.name}"...`);
        const res = await checkAccountSession(acc);
        acc.sessionStatus = res.status;
        acc.sessionMessage = res.message;
        acc.lastCheckedAt = res.lastCheckedAt;
        results.push({ id: acc.id, name: acc.name, ...res });
        addLog(`[${acc.name}] ${res.message}`, res.status === 'ACTIVE' ? 'success' : 'warning');
    }

    saveAccounts(accounts);
    addLog(`🏁 اكتمل فحص الصلاحية لجميع الحسابات بنجاح.`, 'success');
    return { success: true, results, accounts };
}

module.exports = {
    loadAccounts,
    saveAccounts,
    loadComments,
    saveComments,
    loadBoosterConfig,
    saveBoosterConfig,
    generateGroqComment,
    generateGroqConversationPair,
    analyzePostTopicWithGroq,
    resolveCaptionForPost,
    detectTopicFallbackBucket,
    DEFAULT_CONVERSATION_PAIRS,
    addAccountWizard,
    openAccountBrowser,
    toggleAccount,
    deleteAccount,
    updateAccountGender,
    getAccountGender,
    checkAccountSession,
    checkAllAccountsHealth,
    startBoosterCycle,
    stopBoosterCycle,
    getBoosterStatus,
    boostOneAccountOnPost,
    cleanPostUrl,
    notifyTelegram
};
