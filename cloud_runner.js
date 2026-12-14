/**
 * SocialFlow 24/7 Cloud Worker - Page & Group Sharer
 * نظام المشاركة التلقائي السحابي 100% بهوية الصفحة التجارية في المجموعات العامة بالـ ID
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const { createClient } = require('@supabase/supabase-js');

// 1. الإعدادات والبيئة
const SUPABASE_URL = process.env.SUPABASE_URL || 'https://gmddkphzgjufnkaoppie.supabase.co';
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '8946209406:AAFBRxNoA-bqkymvDddkOik2I6QUjMvRaa8';
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID || '1077637435';

const sb = createClient(SUPABASE_URL, SUPABASE_KEY);

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function randomBetween(min, max) {
    return Math.floor(Math.random() * (max - min + 1) + min);
}

// 2. إرسال إشعارات للتيليجرام
async function sendTelegram(text, replyMarkup = null) {
    if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) return;
    try {
        const body = {
            chat_id: TELEGRAM_CHAT_ID,
            text: text,
            parse_mode: 'HTML',
            disable_web_page_preview: false
        };
        if (replyMarkup) body.reply_markup = replyMarkup;

        await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
    } catch (e) {
        console.error('Telegram send error:', e.message);
    }
}

async function sendTelegramPhoto(photoBuffer, caption = '') {
    if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) return;
    try {
        const formData = new FormData();
        formData.append('chat_id', TELEGRAM_CHAT_ID);
        formData.append('photo', new Blob([photoBuffer], { type: 'image/png' }), 'live_status.png');
        if (caption) {
            formData.append('caption', caption);
            formData.append('parse_mode', 'HTML');
        }

        await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendPhoto`, {
            method: 'POST',
            body: formData
        });
    } catch (e) {
        console.error('Telegram photo send error:', e.message);
    }
}

// 3. مسار متصفح كروم في السحاب
function getChromePath() {
    const linuxPaths = ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
    for (const p of linuxPaths) {
        if (fs.existsSync(p)) return p;
    }
    const winPaths = [
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'
    ];
    for (const p of winPaths) {
        if (fs.existsSync(p)) return p;
    }
    return 'google-chrome';
}

async function getPuppeteer() {
    try {
        const mod = await import('puppeteer-core');
        return mod.default || mod;
    } catch (e) {
        const mod = await import('puppeteer');
        return mod.default || mod;
    }
}

// 4. تحميل الجلسات وبيانات الصفحة من Supabase Storage
async function downloadSessions() {
    console.log('📥 جاري تحميل جلسات الصفحة من Supabase Storage...');
    try {
        const { data, error } = await sb.storage.from('bot_sessions').download('sessions.json');
        if (error) {
            console.warn('Note downloading sessions:', error.message);
            return {};
        }
        const text = await data.text();
        return JSON.parse(text);
    } catch (e) {
        console.warn('Session parse note:', e.message);
        return {};
    }
}

// 5. تحميل قائمة المجموعات المستهدفة بالـ IDs
async function loadTargetGroups() {
    console.log('📥 جاري تحميل قائمة المجموعات المستهدفة بالـ IDs...');
    try {
        const { data, error } = await sb.storage.from('bot_sessions').download('target_groups.json');
        if (!error && data) {
            const text = await data.text();
            const groups = JSON.parse(text);
            console.log(`✅ تم تحميل (${groups.length}) مجموعة مستهدفة من السحاب بنجاح!`);
            return groups;
        }
    } catch (e) {}

    // Fallback محلي إذا لم يتوفر في السحاب
    const localPaths = ['target_groups.json', 'custom_groups.json', 'clean_groups.json'];
    for (const lp of localPaths) {
        if (fs.existsSync(lp)) {
            try {
                const list = JSON.parse(fs.readFileSync(lp, 'utf8'));
                console.log(`✅ تم تحميل (${list.length}) مجموعة من الملف المحلي: ${lp}`);
                return list;
            } catch (e) {}
        }
    }
    return [];
}

// 6. تحميل وحفظ حالة دوران المجموعات (Rotation State)
async function loadRotationState() {
    try {
        const { data, error } = await sb.storage.from('bot_sessions').download('group_rotation_state.json');
        if (!error && data) {
            const text = await data.text();
            return JSON.parse(text);
        }
    } catch (e) {}
    return {
        cycle: 1,
        cycle_used_groups: [],
        last_batch_groups: [],
        updated_at: new Date().toISOString()
    };
}

async function saveRotationState(state) {
    try {
        state.updated_at = new Date().toISOString();
        await sb.storage.from('bot_sessions').upload('group_rotation_state.json', Buffer.from(JSON.stringify(state, null, 2)), {
            contentType: 'application/json',
            upsert: true
        });
    } catch (e) {
        console.warn('Error saving rotation state:', e.message);
    }
}


// 8. جلب إحصائيات المنشور الحية من فيسبوك
async function fetchPostGraphStats(postId, token) {
    try {
        const res = await fetch(`https://graph.facebook.com/v19.0/${postId}?fields=reactions.summary(total_count),comments.summary(total_count),shares&access_token=${token}`);
        const data = await res.json();
        return {
            reactionsCount: data.reactions?.summary?.total_count || 0,
            commentsCount: data.comments?.summary?.total_count || 0,
            sharesCount: data.shares?.count || 0
        };
    } catch (e) {
        return null;
    }
}

// 9. مشاركة المنشور داخل مجموعة عامة محددة بالـ ID
// يستخدم www.facebook.com مع هوية الصفحة التجارية (بعد التبديل)
async function shareToGroupByUrl(page, group, postUrl, caption) {
    const groupId = group.id || group.groupId || (group.url ? group.url.match(/groups\/([0-9]+)/)?.[1] : null);
    const groupName = group.name || `مجموعة (${groupId || 'عامة'})`;

    console.log(`\n📢 جاري المشاركة في المجموعة: [${groupName}] (ID: ${groupId})...`);

    if (!groupId) {
        console.log(`⚠️ لا يوجد ID للمجموعة, تخطي...`);
        return false;
    }

    try {
        const groupUrl = `https://www.facebook.com/groups/${groupId}/`;
        await page.goto(groupUrl, { waitUntil: 'domcontentloaded', timeout: 90000 });
        await sleep(8000);

        // فحص تسجيل الدخول
        if (page.url().includes('login') || page.url().includes('checkpoint')) {
            console.log(`⚠️ الحساب غير مسجل دخول أو محظور.`);
            return false;
        }

        // إغلاق أي نوافذ منبثقة
        await page.keyboard.press('Escape');
        await sleep(1000);

        // فحص زر الانضمام إلى المجموعة إذا لم تكن منضمة
        const joinResult = await page.evaluate(() => {
            const btns = Array.from(document.querySelectorAll('div[role="button"], span[role="button"]'));
            const joinBtn = btns.find(b => {
                const t = (b.innerText || '').trim();
                return t === 'انضمام إلى المجموعة' || t === 'Join group' || t === 'انضمام' || t === 'Join Group';
            });
            if (joinBtn) {
                joinBtn.click();
                return 'joined';
            }
            return 'already_member';
        });
        if (joinResult === 'joined') {
            console.log(`📌 تم الانضمام للمجموعة. انتظار...`);
            await sleep(3000);
        }

        // البحث عن زر/مربع النشر ("اكتب شيئًا...")
        const boxClicked = await page.evaluate(() => {
            const spans = Array.from(document.querySelectorAll('span, div[role="button"]'));
            const writeBtn = spans.find(s => {
                const t = (s.innerText || '').trim();
                return (t.includes('اكتب') && !t.includes('تعليق')) || t.includes('Write something');
            });
            if (writeBtn) {
                const btn = writeBtn.closest('div[role="button"]') || writeBtn;
                btn.click();
                return true;
            }
            return false;
        });

        if (!boxClicked) {
            console.log(`ℹ️ لم يتم العثور على صندوق النشر في مجموعة [${groupName}].`);
            return false;
        }

        await sleep(4000);

        // التركيز على حقل الكتابة داخل نافذة إنشاء المنشور
        await page.evaluate(() => {
            const dialogs = Array.from(document.querySelectorAll('div[role="dialog"]'));
            const comp = dialogs.find(d => (d.innerText || '').includes('إنشاء منشور') || (d.innerText || '').includes('Create post'));
            if (!comp) return;
            const editable = comp.querySelector('div[contenteditable="true"], div[role="textbox"]');
            if (editable) editable.focus();
        });
        await sleep(500);

        // كتابة المحتوى
        const postText = `${caption.slice(0, 180)}\n\nتفاصيل المنشور:\n${postUrl}`;
        await page.keyboard.type(postText, { delay: 30 });
        await sleep(3000);

        // الضغط على زر "نشر"
        const postClicked = await page.evaluate(() => {
            const dialogs = Array.from(document.querySelectorAll('div[role="dialog"]'));
            const comp = dialogs.find(d => (d.innerText || '').includes('إنشاء منشور') || (d.innerText || '').includes('Create post')) || document;
            const btns = Array.from(comp.querySelectorAll('div[role="button"], span[role="button"], button'));
            const submitBtn = btns.find(b => {
                const aria = (b.getAttribute('aria-label') || '').trim();
                const txt = (b.innerText || '').trim();
                const disabled = b.getAttribute('aria-disabled') === 'true';
                return !disabled && (aria === 'نشر' || txt === 'نشر' || aria === 'Post' || txt === 'Post');
            });
            if (submitBtn) {
                submitBtn.click();
                return true;
            }
            return false;
        });

        if (postClicked) {
            console.log(`✅ تم الضغط على زر النشر في مجموعة [${groupName}] بنجاح!`);
            await sleep(6000);
            return true;
        } else {
            console.log(`⚠️ لم يتم العثور على زر النشر أو الزر معطل.`);
        }
    } catch (err) {
        console.warn(`خطأ أثناء النشر في المجموعة ${groupName}:`, err.message);
    }
    return false;
}

// =========================================================================
// المحرك الرئيسي السحابي الشامل المخصص للصفحة والمجموعات 100%
// =========================================================================
async function runCloudWorker() {
    console.log('\n======================================================');
    console.log('🚀 [SocialFlow 24/7 Cloud Worker] بدء التشغيل السحابي');
    console.log('📢 النظام: مشاركة الصفحة التجارية في المجموعات العامة بالـ IDs');
    console.log('======================================================\n');

    await sendTelegram(`🚀 <b>[SocialFlow Cloud Worker]</b>\nبدأ السيرفر السحابي العمل الآن لنشر مشاركات الصفحة في المجموعات العامة...`);

    // 1. تحميل الجلسات
    const cloudSessions = await downloadSessions();
    const pageId = cloudSessions.page_id || '1036372629556993';
    const pageAccessToken = cloudSessions.page_access_token || '';
    const mainBotSession = cloudSessions.main_bot;

    // 2. تحميل المجموعات المستهدفة
    const allTargetGroups = await loadTargetGroups();
    const rotationState = await loadRotationState();

    // 3. فحص المنشور المستهدف
    let targetPostUrl = process.env.TARGET_POST_URL || 'https://www.facebook.com/RaslansMarketing/posts/122140737974889779';
    let targetCaption = 'خدمات وتطبيقات التسويق الرقمي وإدارة المطاعم الذكية من Raslans Marketing';

    const { data: posts } = await sb.from('scheduled_posts')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(3);

    if (posts && posts.length > 0) {
        const p = posts[0];
        targetCaption = p.content || targetCaption;
        if (p.post_results?.postUrl) targetPostUrl = p.post_results.postUrl;
        else if (p.post_results?.facebook?.post_id) {
            const parts = p.post_results.facebook.post_id.split('_');
            if (parts[1]) targetPostUrl = `https://www.facebook.com/RaslansMarketing/posts/${parts[1]}`;
        }
    }

    console.log(`📌 المنشور المستهدف: ${targetPostUrl}`);

    // =========================================================================
    // النشر والمشاركة في المجموعات العامة المحددة بالـ IDs بدون تكرار
    // =========================================================================
    console.log('\n--- [مشاركة المنشور في المجموعات العامة بالـ IDs] ---');
    let shareSuccessCount = 0;
    const sharedGroupsReport = [];

    // تصفية المجموعات المستهدفة واستبعاد ما تم نشره في الدورة الحالية
    const usedSet = new Set((rotationState.cycle_used_groups || []).map(g => String(g).trim()));
    let availableGroups = allTargetGroups.filter(g => {
        const id = String(g.id || g.name).trim();
        return !usedSet.has(id);
    });

    if (availableGroups.length === 0 && allTargetGroups.length > 0) {
        console.log('🔄 اكتملت دورة المجموعات بالكامل! بدء دورة جديدة رقم (' + (rotationState.cycle + 1) + ')...');
        rotationState.cycle = (rotationState.cycle || 1) + 1;
        rotationState.cycle_used_groups = [];
        availableGroups = [...allTargetGroups];
    }

    // نحدد حجم الدفعة الحالية (افتراضي: حتى 5 مجموعات في كل تشغيل لحماية الصفحة)
    const batchSize = Math.min(5, availableGroups.length);
    const targetBatch = availableGroups.slice(0, batchSize);

    console.log(`🎯 المستهدف لهذه الدفعة: (${targetBatch.length}) مجموعات عامة.`);

    const puppeteer = await getPuppeteer();
    const chromePath = getChromePath();
    console.log(`🌐 تشغيل المتصفح عبر: ${chromePath}`);

    const browser = await puppeteer.launch({
        executablePath: chromePath,
        headless: 'new',
        protocolTimeout: 120000,
        args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-dev-shm-usage',
            '--disable-notifications',
            '--disable-gpu',
            '--disable-extensions',
            '--disable-background-networking',
            '--no-first-run',
            '--window-size=1280,1000'
        ]
    });

    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 950 });
    await page.setDefaultNavigationTimeout(90000);
    await page.setDefaultTimeout(60000);
    await page.setUserAgent('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36');

    if (mainBotSession && mainBotSession.cookies && mainBotSession.cookies.length > 0) {
        await page.setCookie(...mainBotSession.cookies);
    }

    // =========================================================================
    // التبديل إلى هوية الصفحة التجارية قبل النشر في المجموعات
    // الخطوة 1: فتح صفحة الصفحة التجارية
    // الخطوة 2: الضغط على زر "تبديل الآن" للتبديل إلى هوية الصفحة
    // =========================================================================
    console.log('\n🔄 جاري التبديل إلى هوية الصفحة التجارية...');
    let switchedToPage = false;
    try {
        await page.goto('https://www.facebook.com/RaslansMarketing', { waitUntil: 'domcontentloaded', timeout: 90000 });
        await sleep(6000);
        await page.keyboard.press('Escape');
        await sleep(1000);

        // الضغط على زر "تبديل الآن"
        const switchClicked = await page.evaluate(() => {
            // أولاً: ابحث عن زر "تبديل الآن" بالـ aria-label
            const btns = Array.from(document.querySelectorAll('div[role="button"]'));
            for (const btn of btns) {
                const aria = (btn.getAttribute('aria-label') || '').trim();
                if (aria === 'تبديل الآن' || aria === 'Switch Now') {
                    btn.click();
                    return 'switch_now';
                }
            }
            // ثانياً: ابحث عن span "تبديل الآن" داخل زر
            const spans = Array.from(document.querySelectorAll('span'));
            for (const s of spans) {
                const t = (s.innerText || '').trim();
                if (t === 'تبديل الآن' || t === 'Switch Now') {
                    const btn = s.closest('div[role="button"]') || s;
                    btn.click();
                    return 'switch_now_span';
                }
            }
            return null;
        });

        if (switchClicked) {
            console.log(`✅ تم الضغط على زر التبديل: ${switchClicked}`);
            await sleep(8000);

            // التحقق: هل ظهر i_user cookie (يعني التبديل نجح)
            const updatedCookies = await page.cookies('https://www.facebook.com');
            const iUser = updatedCookies.find(c => c.name === 'i_user');
            if (iUser) {
                switchedToPage = true;
                console.log(`✅ تم التبديل إلى هوية الصفحة التجارية بنجاح! (i_user: ${iUser.value})`);
            } else {
                console.log('⚠️ لم يتم العثور على i_user بعد التبديل');
            }
        } else {
            console.log('⚠️ لم يتم العثور على زر "تبديل الآن"');
        }
    } catch (switchErr) {
        console.warn('⚠️ خطأ أثناء التبديل:', switchErr.message);
    }

    await sendTelegram(switchedToPage 
        ? '✅ تم التبديل إلى هوية الصفحة التجارية Raslans Marketing - جاري النشر في المجموعات...'
        : '⚠️ تعذر التبديل إلى الصفحة - سيتم المحاولة بالهوية الحالية...');

    for (let idx = 0; idx < targetBatch.length; idx++) {
        const grp = targetBatch[idx];
        const gIdentifier = String(grp.id || grp.name).trim();
        const gTitle = grp.name || `جروب ${gIdentifier}`;

        console.log(`\n📢 [المجموعة ${idx + 1}/${targetBatch.length}] جاري المشاركة في: ${gTitle}...`);
        
        const shared = await shareToGroupByUrl(page, grp, targetPostUrl, targetCaption);
        if (shared) {
            shareSuccessCount++;
            rotationState.cycle_used_groups.push(gIdentifier);
            rotationState.last_batch_groups.push(gIdentifier);
            sharedGroupsReport.push(gTitle);

            await sendTelegram(`✅ <b>تمت المشاركة بنجاح في مجموعة عامة:</b>\n👥 <code>${gTitle}</code>\n🎯 الإنجاز: (${shareSuccessCount}/${targetBatch.length})`);
        }

        await sleep(randomBetween(6000, 10000));
    }

    // لقطة شاشة حيّة للمنشور بعد المشاركات
    try {
        await page.goto(targetPostUrl, { waitUntil: 'domcontentloaded', timeout: 90000 });
        await sleep(5000);
        const finalScreen = await page.screenshot();
        await sendTelegramPhoto(finalScreen, `📸 لقطة شاشة حيّة للمنشور بعد تنفيذ المشاركات السحابية`);
    } catch (screenshotErr) {
        console.warn('تعذر التقاط لقطة شاشة نهائية:', screenshotErr.message);
    }

    await browser.close();

    // فحص الإحصائيات الرسمية المحدثة عبر Meta Graph API
    let officialStats = null;
    if (pageAccessToken) {
        const pId = '1036372629556993_122140737974889779';
        officialStats = await fetchPostGraphStats(pId, pageAccessToken);
        if (officialStats) {
            console.log('📊 الإحصائيات الرسمية المحدثة من فيسبوك:', officialStats);
        }
    }

    // حفظ حالة الدوران المحدثة في Supabase Storage
    await saveRotationState(rotationState);

    // التقرير الختامي الشامل
    const statsNote = officialStats ? `\n\n📊 <b>إحصائيات المنشور الرسمية (Meta API):</b>\n` +
        `• إجمالي المشاركات المسجلة: <b>${officialStats.sharesCount}</b>\n` +
        `• إجمالي التعليقات المكتملة: <b>${officialStats.commentsCount}</b>\n` +
        `• إجمالي التفاعلات: <b>${officialStats.reactionsCount}</b>` : '';

    const groupsReportList = sharedGroupsReport.length > 0
        ? `\n📋 <b>المجموعات التي تم النشر فيها:</b>\n` + sharedGroupsReport.map(g => `• ${g}`).join('\n')
        : '';

    const finalMsg = `🎉 <b>اكتمل تشغيل نظام مشاركة المنشور في المجموعات بنجاح 100%!</b>\n\n` +
        `📢 <b>المنشور المستهدف:</b> <a href="${targetPostUrl}">رابط المنشور على فيسبوك</a>\n` +
        `🏢 <b>الصفحة التجارية:</b> <code>Raslans Marketing</code>\n` +
        `👥 <b>المشاركات في المجموعات العامة:</b> (${shareSuccessCount} مجموعات من الدفعة الحالية)\n` +
        `🔄 <b>حالة الدورة السحابية:</b> الدورة رقم (${rotationState.cycle})\n` +
        `🎯 <b>إجمالي المجموعات المغطاة:</b> (${rotationState.cycle_used_groups.length}/${allTargetGroups.length} مجموعة)\n` +
        `☁️ <b>طريقة التشغيل:</b> سحابية بالكامل 100% بدون أي حاجة لفتح اللابتوب.` +
        groupsReportList + statsNote;

    await sendTelegram(finalMsg, {
        inline_keyboard: [
            [{ text: '📊 فحص حالة دورة المجموعات', callback_data: 'check_status' }],
            [{ text: '🚀 مشاركة الآن في المجموعات التالية', callback_data: 'share_now' }]
        ]
    });

    console.log('\n======================================================');
    console.log('🎉 اكتملت العملية بنجاح تام وتم إرسال التقارير والصور للتيليجرام!');
    console.log('======================================================\n');
}

runCloudWorker().catch(async (err) => {
    console.error('Fatal Error:', err);
    await sendTelegram(`❌ <b>خطأ أثناء التشغيل السحابي:</b>\n<code>${err.message}</code>`);
    process.exit(1);
});
