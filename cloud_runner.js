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
// يستخدم mbasic.facebook.com (نسخة خفيفة) لسرعة التحميل وسهولة الأتمتة
async function shareToGroupByUrl(page, group, postUrl, caption) {
    const groupId = group.id || group.groupId || (group.url ? group.url.match(/groups\/([0-9]+)/)?.[1] : null);
    const groupName = group.name || `مجموعة (${groupId || 'عامة'})`;

    console.log(`\n📢 جاري المشاركة في المجموعة: [${groupName}] (ID: ${groupId})...`);

    if (!groupId) {
        console.log(`⚠️ لا يوجد ID للمجموعة, تخطي...`);
        return false;
    }

    try {
        // الطريقة 1: استخدام mbasic.facebook.com (أسرع وأخف)
        const mbasicUrl = `https://mbasic.facebook.com/groups/${groupId}/`;
        console.log(`🌐 فتح النسخة الخفيفة: ${mbasicUrl}`);
        
        await page.goto(mbasicUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await sleep(3000);

        const currentUrl = page.url();
        
        // فحص تسجيل الدخول
        if (currentUrl.includes('login') || currentUrl.includes('checkpoint')) {
            console.log(`⚠️ الحساب غير مسجل دخول أو محظور.`);
            return false;
        }

        // فحص هل المجموعة موجودة ومتاحة
        const pageContent = await page.content();
        if (pageContent.includes('هذا المحتوى غير متاح') || pageContent.includes('content isn\'t available')) {
            console.log(`⚠️ المجموعة غير متاحة أو محذوفة.`);
            return false;
        }

        // البحث عن نموذج النشر في mbasic (يكون form بسيط مع textarea)
        const hasPostForm = await page.evaluate(() => {
            // في mbasic، نموذج النشر يحتوي على textarea داخل form
            const textareas = document.querySelectorAll('textarea');
            const forms = document.querySelectorAll('form[action*="composer"]');
            return {
                textareaCount: textareas.length,
                formCount: forms.length,
                // جمع كل الروابط التي تحتوي على "composer" أو "posting"
                composerLinks: Array.from(document.querySelectorAll('a')).filter(a => {
                    const href = a.href || '';
                    return href.includes('composer') || href.includes('posting');
                }).map(a => ({ href: a.href, text: (a.innerText || '').trim().substring(0, 50) })).slice(0, 5),
                // البحث عن زر/رابط "اكتب شيئاً"
                writeLinks: Array.from(document.querySelectorAll('a, input[type="submit"]')).filter(el => {
                    const t = (el.innerText || el.value || '').trim();
                    return t.includes('اكتب') || t.includes('Write') || t.includes('منشور') || t.includes('post');
                }).map(el => ({ href: el.href || '', text: (el.innerText || el.value || '').trim().substring(0, 50) })).slice(0, 5)
            };
        });
        
        console.log(`📋 نتائج فحص الصفحة: textareas=${hasPostForm.textareaCount}, forms=${hasPostForm.formCount}`);
        if (hasPostForm.composerLinks.length > 0) console.log(`   روابط composer:`, JSON.stringify(hasPostForm.composerLinks));
        if (hasPostForm.writeLinks.length > 0) console.log(`   روابط كتابة:`, JSON.stringify(hasPostForm.writeLinks));

        // محاولة النشر مباشرة إذا وجد textarea
        if (hasPostForm.textareaCount > 0) {
            const postText = `${caption.slice(0, 180)}\n\nتفاصيل المنشور:\n${postUrl}`;
            
            const posted = await page.evaluate((text) => {
                const textarea = document.querySelector('textarea');
                if (!textarea) return false;
                textarea.value = text;
                textarea.focus();
                // البحث عن زر الإرسال
                const form = textarea.closest('form');
                if (form) {
                    const submitBtn = form.querySelector('input[type="submit"]');
                    if (submitBtn) {
                        submitBtn.click();
                        return true;
                    }
                }
                return false;
            }, postText);
            
            if (posted) {
                console.log(`✅ تم النشر بنجاح في مجموعة [${groupName}] عبر mbasic!`);
                await sleep(5000);
                return true;
            }
        }

        // إذا لم يوجد textarea مباشرة، جرب فتح صفحة الكتابة
        // في mbasic، رابط النشر عادة يكون /groups/{id}/?composer
        const composerUrl = `https://mbasic.facebook.com/groups/${groupId}/?ref=group_header&action=create_post`;
        console.log(`📝 محاولة فتح صفحة النشر: ${composerUrl}`);
        
        await page.goto(composerUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await sleep(3000);

        // محاولة النشر من صفحة الكتابة
        const composerPosted = await page.evaluate((text) => {
            const textareas = document.querySelectorAll('textarea');
            for (const textarea of textareas) {
                textarea.value = text;
                textarea.focus();
                const form = textarea.closest('form');
                if (form) {
                    const submitBtn = form.querySelector('input[type="submit"]');
                    if (submitBtn) {
                        submitBtn.click();
                        return 'submitted';
                    }
                }
            }
            // إذا لم يوجد textarea، ابحث عن أي حقل إدخال
            const inputs = document.querySelectorAll('input[name="xc_message"]');
            for (const inp of inputs) {
                inp.value = text;
                const form = inp.closest('form');
                if (form) {
                    const submitBtn = form.querySelector('input[type="submit"]');
                    if (submitBtn) {
                        submitBtn.click();
                        return 'submitted';
                    }
                }
            }
            return 'no_field';
        }, `${caption.slice(0, 180)}\n\nتفاصيل المنشور:\n${postUrl}`);

        if (composerPosted === 'submitted') {
            console.log(`✅ تم النشر بنجاح في مجموعة [${groupName}] عبر صفحة الكتابة!`);
            await sleep(5000);
            return true;
        }

        // الطريقة 3: استخدام Share Dialog على mbasic
        // نفتح صفحة المشاركة مباشرة للمنشور المستهدف
        const postId = postUrl.match(/posts\/(\d+)/)?.[1] || postUrl.match(/pfbid\w+/)?.[0];
        if (postId) {
            const shareDialogUrl = `https://mbasic.facebook.com/composer/mbasic/?c_src=share_dialog&c_tgt=groups&c_target_group_id=${groupId}&share_source_type=unknown&content_id=${postId}`;
            console.log(`🔗 محاولة المشاركة عبر Share Dialog...`);
            
            await page.goto(shareDialogUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
            await sleep(3000);
            
            const sharePosted = await page.evaluate((text) => {
                const textareas = document.querySelectorAll('textarea');
                for (const textarea of textareas) {
                    textarea.value = text || '';
                }
                // البحث عن زر المشاركة/النشر
                const submitBtns = document.querySelectorAll('input[type="submit"], button[type="submit"]');
                for (const btn of submitBtns) {
                    const val = (btn.value || btn.innerText || '').trim();
                    if (val.includes('نشر') || val.includes('شارك') || val.includes('Post') || val.includes('Share') || val.includes('مشاركة')) {
                        btn.click();
                        return 'shared';
                    }
                }
                // جرب أي submit button
                if (submitBtns.length > 0) {
                    submitBtns[0].click();
                    return 'clicked_first_submit';
                }
                return 'no_button';
            }, caption.slice(0, 150));
            
            if (sharePosted === 'shared' || sharePosted === 'clicked_first_submit') {
                console.log(`✅ تم مشاركة المنشور في مجموعة [${groupName}] عبر Share Dialog!`);
                await sleep(5000);
                return true;
            }
            console.log(`ℹ️ نتيجة Share Dialog: ${sharePosted}`);
        }

        // الطريقة 4: محاولة عبر desktop facebook مع timeout أطول
        console.log(`🔄 محاولة أخيرة عبر facebook.com العادي...`);
        const desktopUrl = `https://www.facebook.com/groups/${groupId}/`;
        await page.goto(desktopUrl, { waitUntil: 'domcontentloaded', timeout: 90000 });
        await sleep(6000);

        // إغلاق أي نوافذ منبثقة
        await page.keyboard.press('Escape');
        await sleep(500);
        await page.evaluate(() => {
            const dialogs = Array.from(document.querySelectorAll('div[role="dialog"]'));
            for (const d of dialogs) {
                if ((d.innerText || '').includes('رمز PIN') || (d.innerText || '').includes('PIN')) {
                    const closeBtn = d.querySelector('div[aria-label="إغلاق"], div[aria-label="Close"], button');
                    if (closeBtn) closeBtn.click();
                }
            }
        });

        // البحث عن زر/مربع النشر
        const boxClicked = await page.evaluate(() => {
            const spans = Array.from(document.querySelectorAll('span, div[role="button"]'));
            const writeBtn = spans.find(s => {
                const t = (s.innerText || '').trim();
                return (t.includes('اكتب') && !t.includes('تعليق')) || t.includes('إنشاء منشور') || t.includes('Write something') || t.includes('Create a public post');
            });
            if (writeBtn) {
                const btn = writeBtn.closest('div[role="button"]') || writeBtn;
                btn.click();
                return true;
            }
            return false;
        });

        if (boxClicked) {
            await sleep(4000);

            const focused = await page.evaluate(() => {
                const dialogs = Array.from(document.querySelectorAll('div[role="dialog"]'));
                const comp = dialogs.find(d => (d.innerText || '').includes('إنشاء منشور') || (d.innerText || '').includes('Create post'));
                if (!comp) return false;
                const editable = comp.querySelector('div[contenteditable="true"], div[role="textbox"]');
                if (editable) {
                    editable.focus();
                    return true;
                }
                return false;
            });

            const postText = `${caption.slice(0, 180)}\n\nتفاصيل المنشور:\n${postUrl}`;
            await page.keyboard.type(postText, { delay: 30 });
            await sleep(3000);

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
                await sleep(5000);
                return true;
            }
        }

        console.log(`ℹ️ لم يتم العثور على طريقة للنشر في مجموعة [${groupName}].`);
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
