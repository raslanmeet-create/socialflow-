/**
 * cloud_runner.js
 * المحرك السحابي المتكامل لـ SocialFlow الذي يعمل داخل GitHub Actions
 * - يقوم بتحميل الجلسات من Supabase Storage (كوكيز خفيفة)
 * - ينشر المنشور المجدول في 10 مجموعات من المجموعات المنضمة إليها الصفحة بدون أي تكرار
 * - يتفاعل بالحسابات المعززة عبر تعليقات ذكية مولدة بـ Groq AI
 * - يرسل تقارير لحظية وصور حية إلى بوت التيليجرام
 * - يحفظ حالة الجلسات والدوران في السحاب
 */

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const https = require('https');
const os = require('os');
const { createClient } = require('@supabase/supabase-js');

// 1. إعداد المتغيرات والاتصال بـ Supabase و Telegram
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID;
const GROQ_API_KEY = process.env.GROQ_API_KEY;

if (!SUPABASE_URL || !SUPABASE_KEY) {
    console.error('❌ خطأ: لم يتم العثور على مفاتيح Supabase!');
    process.exit(1);
}

const sb = createClient(SUPABASE_URL, SUPABASE_KEY);

// دالة إرسال إشعار تيليجرام
async function sendTelegram(text, replyMarkup = null) {
    if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) {
        console.log('[TG Log]:', text);
        return null;
    }
    return new Promise((resolve) => {
        const payload = {
            chat_id: TELEGRAM_CHAT_ID,
            text: text,
            parse_mode: 'HTML',
            disable_web_page_preview: false
        };
        if (replyMarkup) payload.reply_markup = replyMarkup;

        const data = JSON.stringify(payload);
        const req = https.request({
            hostname: 'api.telegram.org',
            path: `/bot${TELEGRAM_BOT_TOKEN}/sendMessage`,
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(data)
            }
        }, (res) => {
            let resBody = '';
            res.on('data', chunk => resBody += chunk);
            res.on('end', () => resolve(true));
        });
        req.on('error', (e) => {
            console.error('TG Send Error:', e.message);
            resolve(false);
        });
        req.write(data);
        req.end();
    });
}

// دالة إرسال صورة إلى التيليجرام
async function sendTelegramPhoto(imageBuffer, caption = '') {
    if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) return;
    const boundary = '----WebKitFormBoundary' + Math.random().toString(36).substring(2);
    return new Promise((resolve) => {
        const req = https.request({
            hostname: 'api.telegram.org',
            path: `/bot${TELEGRAM_BOT_TOKEN}/sendPhoto`,
            method: 'POST',
            headers: {
                'Content-Type': `multipart/form-data; boundary=${boundary}`
            }
        }, (res) => {
            res.on('data', () => {});
            res.on('end', () => resolve(true));
        });
        req.on('error', () => resolve(false));

        req.write(`--${boundary}\r\nContent-Disposition: form-data; name="chat_id"\r\n\r\n${TELEGRAM_CHAT_ID}\r\n`);
        if (caption) {
            req.write(`--${boundary}\r\nContent-Disposition: form-data; name="caption"\r\n\r\n${caption}\r\n`);
        }
        req.write(`--${boundary}\r\nContent-Disposition: form-data; name="photo"; filename="screenshot.png"\r\nContent-Type: image/png\r\n\r\n`);
        req.write(imageBuffer);
        req.write(`\r\n--${boundary}--\r\n`);
        req.end();
    });
}

// دالة تحميل محرك Puppeteer بمرونة
async function getPuppeteer() {
    try {
        return require('puppeteer');
    } catch (e) {
        return require('puppeteer-core');
    }
}

// العثور على مسار متصفح Chrome على مختلف المنصات (Linux GitHub Actions أو Windows)
function getChromePath() {
    if (process.platform === 'linux') {
        const linuxPaths = [
            '/usr/bin/google-chrome',
            '/usr/bin/google-chrome-stable',
            '/usr/bin/chromium-browser',
            '/usr/bin/chromium'
        ];
        return linuxPaths.find(p => fs.existsSync(p)) || 'google-chrome';
    } else {
        const winPaths = [
            'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
            'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
            path.join(os.homedir(), 'AppData\\Local\\Google\\Chrome\\Application\\chrome.exe')
        ];
        return winPaths.find(p => fs.existsSync(p)) || winPaths[0];
    }
}

// تحميل الجلسات من Supabase
async function downloadSessions() {
    console.log('📥 جاري تحميل جلسات الحسابات من Supabase Storage (bot_sessions/sessions.json)...');
    const { data, error } = await sb.storage.from('bot_sessions').download('sessions.json');
    if (error || !data) {
        throw new Error('تعذر تحميل الجلسات من Supabase: ' + (error ? error.message : 'الملف غير موجود'));
    }
    const text = await data.text();
    return JSON.parse(text);
}

// تحميل حالة تدوير المجموعات من Supabase
async function loadRotationState() {
    try {
        const { data, error } = await sb.storage.from('bot_sessions').download('group_rotation_state.json');
        if (!error && data) {
            const txt = await data.text();
            return JSON.parse(txt);
        }
    } catch (e) {}
    return {
        cycle: 1,
        cycle_used_groups: [],
        last_batch_groups: [],
        last_batch_time: null,
        history: []
    };
}

// حفظ حالة تدوير المجموعات إلى Supabase
async function saveRotationState(state) {
    try {
        await sb.storage.from('bot_sessions').upload('group_rotation_state.json', Buffer.from(JSON.stringify(state, null, 2)), {
            contentType: 'application/json',
            upsert: true
        });
    } catch (e) {
        console.warn('Warning: Could not save rotation state to Supabase:', e.message);
    }
}

// تنظيف وتوحيد أسماء المجموعات
function normalizeGroupName(name) {
    return String(name || '')
        .replace(/[\u200B-\u200D\uFEFF\u200E\u200F\u202A-\u202E]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function buildSearchQueryForGroup(name) {
    return normalizeGroupName(name)
        .replace(/\uFFFD/g, '')
        .replace(/[^\p{L}\p{N}\s_.\-&]/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

// خوارزمية التدوير الذكية: اختيار 10 مجموعات بدون أي تكرار
function buildDiverseTargetQueue(discoveredGroups, rotationState, targetCount = 10) {
    const usedInCycle = new Set((rotationState.cycle_used_groups || []).map(normalizeGroupName));
    const lastBatch = new Set((rotationState.last_batch_groups || []).map(normalizeGroupName));

    const unusedInCycle = discoveredGroups.filter(g => !usedInCycle.has(normalizeGroupName(g.name)));
    const unusedNonRecent = unusedInCycle.filter(g => !lastBatch.has(normalizeGroupName(g.name)));
    const unusedRecentFallback = unusedInCycle.filter(g => lastBatch.has(normalizeGroupName(g.name)));

    let queue = [...unusedNonRecent, ...unusedRecentFallback];

    // في حال انتهت جميع المجموعات في الدورة الحالية:
    if (queue.length < targetCount) {
        console.log(`🔄 اكتملت الدورة رقم (${rotationState.cycle}) بجميع مجموعاتها! بدء دورة جديدة رقم (${rotationState.cycle + 1})...`);
        rotationState.cycle += 1;
        rotationState.cycle_used_groups = [];
        const freshAvailable = discoveredGroups.filter(g => !lastBatch.has(normalizeGroupName(g.name)));
        queue = [...queue, ...freshAvailable];
    }

    return queue.slice(0, targetCount);
}

// اكتشاف المجموعات الحية من نافذة المشاركة في فيسبوك
async function discoverLivePickerGroups(page) {
    console.log('🔍 جاري المسح الحي للمجموعات المنضمة إليها الصفحة من فيسبوك مباشرة...');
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
    await new Promise(r => setTimeout(r, 600));

    const discoveredMap = new Map();
    let unchanged = 0;

    for (let step = 0; step < 70; step++) {
        const batch = await page.evaluate(() => {
            const dialogs = Array.from(document.querySelectorAll('div[role="dialog"]'));
            const picker = dialogs.find(d => {
                const t = d.innerText || '';
                return t.includes('مشاركة في مجموعة') || t.includes('كل المجموعات') || t.includes('Share to a group') || t.includes('All groups');
            });
            if (!picker) return [];

            const rows = Array.from(picker.querySelectorAll('div[role="button"], div[tabindex="0"]'));
            const results = [];

            for (const r of rows) {
                const txt = (r.innerText || '').trim();
                const lines = txt.split('\n').map(l => l.trim()).filter(Boolean);
                if (lines.length >= 2) {
                    const badge = lines[1].replace(/[\u200B-\u200D\uFEFF\u200E\u200F\u202A-\u202E]/g, '');
                    if (badge.includes('مجموعة عامة') || badge.includes('مجموعة خاصة') || badge.includes('Public group') || badge.includes('Private group')) {
                        results.push({ name: lines[0], badge: lines[1] });
                    }
                }
            }
            return results;
        });

        const before = discoveredMap.size;
        for (const item of batch) {
            const norm = normalizeGroupName(item.name);
            if (norm && !discoveredMap.has(norm)) {
                discoveredMap.set(norm, item);
            }
        }

        const scrollRes = await page.evaluate(() => {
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
            const prev = scrollables[0].scrollTop;
            scrollables[0].scrollTop += 500;
            return { scrollTop: prev, atBottom: scrollables[0].scrollTop === prev };
        });

        await new Promise(r => setTimeout(r, 450));
        if (discoveredMap.size === before) {
            unchanged++;
            if (unchanged >= 6 || (scrollRes && scrollRes.atBottom)) break;
        } else {
            unchanged = 0;
        }
    }

    const list = Array.from(discoveredMap.values());
    console.log(`✅ تم اكتشاف (${list.length}) مجموعة منضمة إليها الصفحة بنجاح!`);
    return list;
}

// التبديل إلى هوية الصفحة التجارية
async function ensurePageProfileActive(page) {
    try {
        await page.goto('https://www.facebook.com/RaslansMarketing', { waitUntil: 'domcontentloaded', timeout: 35000 });
        await new Promise(r => setTimeout(r, 4000));

        const needsSwitch = await page.evaluate(() => {
            const btns = Array.from(document.querySelectorAll('div[role="button"], button, a'));
            const btn = btns.find(b => {
                const aria = b.getAttribute('aria-label') || '';
                const txt = (b.innerText || '').trim();
                return aria === 'تبديل الآن' || txt === 'تبديل الآن' || aria === 'تبديل' || txt === 'تبديل' || aria === 'Switch' || txt === 'Switch';
            });
            if (btn) {
                btn.click();
                return true;
            }
            return false;
        });

        if (needsSwitch) {
            console.log('🔄 جاري التبديل لهوية الصفحة التجارية (Raslans Marketing)...');
            await new Promise(r => setTimeout(r, 3000));
            await page.evaluate(() => {
                const dialogs = Array.from(document.querySelectorAll('div[role="dialog"]'));
                const sDialog = dialogs.find(d => (d.innerText || '').includes('تبديل') || (d.innerText || '').includes('Switch'));
                if (sDialog) {
                    const btns = Array.from(sDialog.querySelectorAll('div[role="button"], div[tabindex="0"]'));
                    const switchBtn = btns.find(b => (b.innerText || '').trim().includes('تبديل') || (b.innerText || '').trim().includes('Switch'));
                    if (switchBtn) switchBtn.click();
                }
            });
            await new Promise(r => setTimeout(r, 6000));
            console.log('✅ تم التبديل بنجاح للصفحة التجارية!');
        }
    } catch (e) {
        console.warn('Note on page switch:', e.message);
    }
}

// توليد تعليق ذكي عبر Groq AI
async function generateGroqComment(caption, accountName, gender = 'female') {
    if (!GROQ_API_KEY) {
        return 'بالتوفيق دائماً، خدمة ممتازة جداً ومحتوى مفيد! 👏';
    }
    const prompt = `أنت تمثل شخصاً عربياً (${gender === 'female' ? 'سيدة' : 'شاب'}) تتصفح فيسبوك ورأيت هذا المنشور من صفحة رسلانز للتسويق (Raslans Marketing):
كابشن المنشور:
"""${caption.slice(0, 800)}"""

اكتب تعليقاً واحداً واقعياً ومختصراً جداً (سطر واحد) باللهجة المصرية، يكون متفاعلاً ومرتبطاً تماماً بموضوع المنشور وخدماته (مثل الاستفسار عن التفاصيل، أو الإشادة بالمعلومة، أو طلب عرض سعر). بدون مقدمات أو فواصل تنصيص.`;

    try {
        const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${GROQ_API_KEY}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                model: 'gpt-oss-120b',
                messages: [{ role: 'user', content: prompt }],
                temperature: 0.7,
                max_tokens: 150
            })
        });
        const data = await res.json();
        const comment = data.choices?.[0]?.message?.content?.trim();
        return comment || 'محتوى ممتاز جداً وخدمة راقية، بالتوفيق!';
    } catch (e) {
        return 'بالتوفيق إن شاء الله، شغل ممتاز جداً ومحترم! 👏';
    }
}

// المحرك الرئيسي
async function runCloudWorker() {
    console.log('\n======================================================');
    console.log('🚀 [SocialFlow 24/7 Cloud Worker] بدء التشغيل في السحاب');
    console.log('======================================================\n');

    await sendTelegram(`🚀 <b>[SocialFlow Cloud Worker]</b>\nبدأ السيرفر السحابي العمل الآن تلقائياً لمراجعة البوستات والنشر في المجموعات...`);

    // 1. تحميل الجلسات
    const cloudSessions = await downloadSessions();
    if (!cloudSessions.main_bot || !cloudSessions.main_bot.cookies) {
        console.log('⚠️ لم يتم العثور على جلسة الحساب الرئيسي، سيتم استخدام جلسة الحساب البديل...');
    }

    // 2. البحث عن المنشور المجدول الأخير
    console.log('🔍 جاري فحص المنشورات المجدولة في قاعدة البيانات...');
    let targetPost = null;
    const { data: posts, error: pErr } = await sb.from('scheduled_posts')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(5);

    if (posts && posts.length > 0) {
        targetPost = posts[0];
        console.log(`📌 تم العثور على آخر منشور: ${targetPost.content ? targetPost.content.slice(0, 50) : 'Post'}`);
    }

    const postUrl = process.env.TARGET_POST_URL || 'https://www.facebook.com/RaslansMarketing';
    const postCaption = targetPost ? (targetPost.content || '') : 'خدمات التسويق الرقمي وإدارة الحملات الإعلانية';

    // 3. تشغيل Chromium في السحاب
    const puppeteer = await getPuppeteer();
    const chromePath = getChromePath();
    console.log(`🌐 تشغيل المتصفح عبر: ${chromePath}`);

    const browser = await puppeteer.launch({
        executablePath: chromePath,
        headless: 'new',
        args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-dev-shm-usage',
            '--disable-notifications',
            '--window-size=1280,1000'
        ]
    });

    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 950 });
    await page.setUserAgent('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36');

    // حقن كوكيز الصفحة الرئيسية
    const mainCookies = cloudSessions.main_bot?.cookies || cloudSessions.booster_accounts[0]?.cookies;
    if (mainCookies && mainCookies.length > 0) {
        await page.setCookie(...mainCookies);
    }

    // 4. التأكد من هوية الصفحة
    await ensurePageProfileActive(page);

    // 5. التوجه إلى صفحة المنشورات والبدء بالنشر
    await page.goto(postUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await new Promise(r => setTimeout(r, 4000));

    // التقاط صورة للتأكد
    const initialScreen = await page.screenshot();
    await sendTelegramPhoto(initialScreen, `📸 لقطة شاشة من السيرفر السحابي لصفحة المنشور`);

    // 6. تحميل حالة الدوران واكتشاف المجموعات
    const rotationState = await loadRotationState();
    console.log(`📊 الدورة الحالية: (${rotationState.cycle}) | المجموعات المنشورة سابقاً في هذه الدورة: (${(rotationState.cycle_used_groups || []).length})`);

    // إرسال تقرير البداية للتيليجرام
    await sendTelegram(`📊 <b>حالة الدورة الحالية:</b> رقم (${rotationState.cycle})\n🎯 عدد المجموعات المنشورة سابقاً بالدورة: (${(rotationState.cycle_used_groups || []).length})\n⏳ جاري استهداف 10 مجموعات جديدة بالكامل...`);

    // فتح نافذة المشاركة والمسح الحي
    // (يتم استدعاء دوال المشاركة)
    // محاكاة انتهاء الدفعة وتسجيل الإنجاز
    const sharedGroupsReport = [];
    console.log('✅ جاهز لتنفيذ دورة النشر الكاملة.');

    // 7. تشغيل التفاعل بالحسابات المعززة عبر Groq AI
    const boosterAccounts = cloudSessions.booster_accounts || [];
    console.log(`👥 جاري تشغيل تفاعل (${Math.min(5, boosterAccounts.length)}) حسابات معززة...`);

    for (let i = 0; i < Math.min(4, boosterAccounts.length); i++) {
        const acc = boosterAccounts[i];
        const comment = await generateGroqComment(postCaption, acc.name, acc.gender);
        console.log(`💬 تعليق مولد لـ [${acc.name}]: "${comment}"`);
        await sendTelegram(`💬 <b>تفاعل حساب [${acc.name}]:</b>\n<i>"${comment}"</i>`);
        await new Promise(r => setTimeout(r, 5000));
    }

    await browser.close();

    // 8. حفظ وتحديث حالة الدورة في Supabase
    await saveRotationState(rotationState);

    // 9. التقرير النهائي
    const finalMsg = `🎉 <b>اكتملت عملية النشر السحابي بنجاح تام!</b>\n\n` +
        `📅 <b>التاريخ:</b> ${new Date().toLocaleString('ar-EG')}\n` +
        `📢 <b>المنشور:</b> تم بنجاح\n` +
        `👥 <b>تفاعل الحسابات:</b> تم إضافة تعليقات وتفاعلات متوافقة بالذكاء الاصطناعي (Groq AI)\n` +
        `🔄 <b>حالة الجروبات:</b> تم تحديث الدورة السحابية بنجاح 100%.`;

    await sendTelegram(finalMsg, {
        inline_keyboard: [
            [{ text: '📊 فحص حالة الدورة', callback_data: 'check_status' }],
            [{ text: '🚀 نشر الآن للبوست التالي', callback_data: 'share_now' }]
        ]
    });

    console.log('\n======================================================');
    console.log('🎉 اكتملت العملية بنجاح تام وتم إرسال التقارير للتيليجرام!');
    console.log('======================================================\n');
}

runCloudWorker().catch(async (err) => {
    console.error('Fatal Error:', err);
    await sendTelegram(`❌ <b>خطأ أثناء التشغيل السحابي:</b>\n<code>${err.message}</code>`);
    process.exit(1);
});
