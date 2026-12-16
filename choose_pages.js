// اختيار الصفحات اللي بوت الجروبات المحلي ينشر باسمها، وعدد الجروبات لكل منشور
// التشغيل: choose_pages.bat (أو: node choose_pages.js)
const fs = require('fs');
const path = require('path');
const readline = require('readline');
require('dotenv').config();

const CONFIG_PATH = path.join(__dirname, 'client_config.json');

function loadConfig() {
    try { return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')); } catch (e) { return {}; }
}

function saveConfig(cfg) {
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), 'utf8');
}

// الصفحات المربوطة في الموقع (من Supabase)
async function loadLinkedPages() {
    if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return [];
    try {
        const { createClient } = require('@supabase/supabase-js');
        const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
        const { data } = await sb.from('user_profiles').select('selected_pages');
        const pages = new Map();
        for (const row of data || []) {
            for (const p of row.selected_pages || []) {
                if (p && p.id && !pages.has(String(p.id))) {
                    pages.set(String(p.id), { id: String(p.id), name: p.name || String(p.id) });
                }
            }
        }
        return [...pages.values()];
    } catch (e) {
        console.log('⚠️ تعذر جلب الصفحات من الموقع:', e.message);
        return [];
    }
}

async function main() {
    const cfg = loadConfig();
    if (!Array.isArray(cfg.pages)) {
        cfg.pages = [{ id: '1036372629556993', name: 'Raslans Marketing', url: 'https://www.facebook.com/RaslansMarketing', enabled: true }];
    }
    if (!cfg.groups_per_post) cfg.groups_per_post = 8;

    // إضافة صفحات الموقع غير الموجودة (مقفولة لحد ما تفعّلها)
    for (const lp of await loadLinkedPages()) {
        if (!cfg.pages.some(p => String(p.id) === lp.id)) {
            cfg.pages.push({ id: lp.id, name: lp.name, url: `https://www.facebook.com/${lp.id}`, enabled: false });
        }
    }

    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const ask = (q) => new Promise(res => rl.question(q, a => res(a.trim())));

    while (true) {
        console.log('\n==============================================');
        console.log(' 🏢 الصفحات اللي البوت بينشر باسمها في الجروبات');
        console.log('==============================================');
        cfg.pages.forEach((p, i) => {
            console.log(` ${i + 1}) ${p.enabled ? '✅ مفعّلة ' : '⬜ مقفولة'}  ${p.name}  (${p.id})`);
        });
        console.log(`\n 🎯 عدد الجروبات لكل منشور: ${cfg.groups_per_post}`);
        console.log('\n اكتب رقم الصفحة عشان تفعّلها أو تقفلها');
        console.log(' a = إضافة صفحة يدوي | n = تغيير عدد الجروبات | s = حفظ وخروج | q = خروج من غير حفظ');

        const choice = (await ask('\n اختيارك: ')).toLowerCase();

        if (choice === 's') {
            saveConfig(cfg);
            const on = cfg.pages.filter(p => p.enabled).map(p => p.name);
            console.log(`\n💾 تم الحفظ. الصفحات المفعّلة: ${on.length ? on.join('، ') : 'ولا صفحة'}`);
            console.log('ℹ️ البوت بيقرا التغيير لوحده في الدورة الجاية، مش محتاج تعيد تشغيله.');
            break;
        }
        if (choice === 'q') {
            console.log('\nخروج من غير حفظ.');
            break;
        }
        if (choice === 'n') {
            const n = Number(await ask(' عدد الجروبات لكل منشور (1 - 30): '));
            if (n >= 1 && n <= 30) cfg.groups_per_post = Math.floor(n);
            else console.log(' ⚠️ رقم غير صحيح.');
            continue;
        }
        if (choice === 'a') {
            const id = await ask(' ID الصفحة (رقم): ');
            if (!/^\d{5,}$/.test(id)) { console.log(' ⚠️ الـ ID لازم يكون أرقام بس.'); continue; }
            const name = await ask(' اسم الصفحة زي ما بيظهر على فيسبوك بالظبط: ');
            const url = await ask(' رابط الصفحة (Enter = استخدام الـ ID): ');
            const existing = cfg.pages.find(p => String(p.id) === id);
            const entry = { id, name: name || id, url: url.startsWith('http') ? url : `https://www.facebook.com/${id}`, enabled: true };
            if (existing) Object.assign(existing, entry); else cfg.pages.push(entry);
            continue;
        }
        const idx = Number(choice) - 1;
        if (Number.isInteger(idx) && cfg.pages[idx]) {
            cfg.pages[idx].enabled = !cfg.pages[idx].enabled;
        } else {
            console.log(' ⚠️ اختيار غير صحيح.');
        }
    }

    rl.close();
}

main();
