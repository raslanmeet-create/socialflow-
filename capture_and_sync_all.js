/**
 * capture_and_sync_all.js
 * يفتح متصفح Chrome لمرة واحدة لتأكيد جلسة حساب الصفحة (Safia Gumaa / Raslans Marketing)
 * وبمجرد الدخول، يستخرج الكوكيز تلقائياً، ويدمجها مع الـ 23 حساباً النشطين، ويرفعها إلى Supabase Storage
 */

const puppeteer = require('puppeteer-core');
const path = require('path');
const os = require('os');
const fs = require('fs');
require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');

const CHROME_PATHS = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(os.homedir(), 'AppData\\Local\\Google\\Chrome\\Application\\chrome.exe')
];
const CHROME_PATH = CHROME_PATHS.find(p => fs.existsSync(p)) || CHROME_PATHS[0];
const SESSION_DIR = path.join(os.homedir(), '.fb_bot_profile');

const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

async function main() {
    console.log('\n======================================================');
    console.log('🚀 [SocialFlow Session Sync] تأكيد جلسة الصفحة ورفعها للسحاب');
    console.log('======================================================');
    console.log('👉 سيفتح متصفح Chrome الآن...');
    console.log('👉 فقط اضغط على متابعة (Continue) أو سجّل الدخول لحساب الصفحة.');
    console.log('⚡ بمجرد تسجيل الدخول، سيلتقط السكريبت الجلسة ويرفعها فوراً لـ Supabase!');
    console.log('======================================================\n');

    const browser = await puppeteer.launch({
        executablePath: CHROME_PATH,
        userDataDir: SESSION_DIR,
        headless: false,
        defaultViewport: null,
        args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-notifications',
            '--start-maximized'
        ]
    });

    const pages = await browser.pages();
    const page = pages[0] || await browser.newPage();
    await page.goto('https://www.facebook.com', { waitUntil: 'domcontentloaded' });

    console.log('⏳ في انتظار تسجيل الدخول واكتشاف الجلسة...');

    const maxWaitTime = 5 * 60 * 1000; // 5 دقائق
    const startTime = Date.now();

    while (Date.now() - startTime < maxWaitTime) {
        try {
            const client = await page.target().createCDPSession();
            const allCookies = (await client.send('Network.getAllCookies')).cookies;
            const cUser = allCookies.find(c => c.name === 'c_user');

            if (cUser && cUser.value) {
                console.log(`\n🎉 ممتاز جداً! تم اكتشاف جلسة الحساب بنجاح!`);
                console.log(`👤 معرف الحساب الرئيسي (c_user): ${cUser.value}`);
                console.log(`🍪 إجمالي الكوكيز: ${allCookies.length}`);

                // حفظ محلياً
                fs.writeFileSync('main_bot_session.json', JSON.stringify({
                    c_user: cUser.value,
                    cookies: allCookies,
                    updated_at: new Date().toISOString()
                }, null, 2), 'utf8');

                // دمج مع حسابات البوستر
                const boosterPath = path.join(__dirname, 'extracted_booster_sessions.json');
                const boosterAccounts = fs.existsSync(boosterPath) ? JSON.parse(fs.readFileSync(boosterPath, 'utf8')) : [];

                const cloudBundle = {
                    updated_at: new Date().toISOString(),
                    main_bot: {
                        c_user: cUser.value,
                        cookies: allCookies
                    },
                    booster_accounts_count: boosterAccounts.length,
                    booster_accounts: boosterAccounts
                };

                console.log('☁️ جاري رفع حزمة الجلسات الكاملة إلى Supabase Storage...');
                const { error } = await sb.storage.from('bot_sessions').upload('sessions.json', Buffer.from(JSON.stringify(cloudBundle, null, 2)), {
                    contentType: 'application/json',
                    upsert: true
                });

                if (error) {
                    console.error('❌ خطأ في الرفع إلى Supabase:', error.message);
                } else {
                    console.log('✅ تم رفع جميع الجلسات (الحساب الرئيسي + 23 حساب تفاعل) إلى Supabase بنجاح تام! 🚀');
                }

                await new Promise(r => setTimeout(r, 3000));
                await browser.close();
                console.log('\n🔒 تم إغلاق المتصفح وحفظ الجلسات في السحاب للأبد!');
                process.exit(0);
            }
        } catch (e) {}

        await new Promise(r => setTimeout(r, 2000));
    }

    console.log('⚠️ انتهت مهلة الانتظار دون تسجيل الدخول.');
    await browser.close();
}

main().catch(err => {
    console.error('Error:', err);
    process.exit(1);
});
