// عقل بوت رسائل رسلان: يحول رسالة العميل لرد ثابت من raslan.json. لا يتصل بأي خدمة ولا يخترع سعر أو وعد.
const facts = require('./raslan.json');

const norm = (s) => String(s || '').toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))
    .replace(/[^\p{L}\p{N}+]+/gu, ' ').trim();

// يطابق بداية الكلمة، مع السماح بحروف الجر والعطف الملتصقة بها. علامة = في أول الكلمة معناها تطابق كامل
const has = (text, words) => words.some((w) => new RegExp(`(^| )(و|ف|ب|ل|ك|ال|بال|وال|لل|ول)?${norm(w)}${w[0] === '=' ? '( |$)' : ''}`, 'u').test(text));

const WORDS = {
    human: ['موظف', 'حد يرد', 'حد يكلمني', 'كلموني', 'اتصلوا بيا', 'خدمه العملاء', 'اكلم حد', 'اكلم فارس', 'شكوي', 'اشتكي', 'مشكله مع', 'استرداد', 'فلوسي', '=human', '=agent', 'talk to', 'speak to', 'complain', 'refund', 'call me'],
    consult: ['استشاره', 'احجز', 'حجز', 'ابدا معاكم', 'عايز اشترك', 'consult', '=book', 'appointment', 'get started'],
    packages: ['باقه', 'باقات', 'باكدج', 'سعر', 'اسعار', 'بكام', 'تكلفه', 'عرض سعر', 'package', 'price', 'pricing', '=cost', 'how much', 'quote'],
    hours: ['مواعيد', 'فاتحين', 'ساعات العمل', 'الجمعه', 'working hours', 'friday'],
    location: ['عنوان', 'مكانكم', 'مقركم', 'فين', 'لوكيشن', 'location', 'address', 'where are you'],
    contact: ['رقم', 'واتس', 'تليفون', 'ايميل', 'اتواصل', 'phone', 'whatsapp', 'email', 'contact'],
    work: ['اعمالكم', 'سابقه اعمال', 'شغلكم', 'نماذج', 'portfolio', 'your work', 'previous work'],
    services: ['خدمات', 'خدمه', 'بتعملوا ايه', 'بتقدموا ايه', 'تسويق', 'service', 'what do you do', 'marketing'],
    hello: ['سلام', 'اهلا', '=هاي', 'صباح', 'مساء', 'hello', '=hi', '=hey', '=start', '=ابدا'],
    thanks: ['شكرا', 'متشكر', 'تسلم', 'thank']
};

const list = (l) => facts.packages.map((p) => l === 'ar'
    ? `${p.name}: من ${p.egp} جنيه أو ${p.sar} ريال ${p.per.ar}\n${p.d.ar}`
    : `${p.name}: from EGP ${p.egp} or SAR ${p.sar} ${p.per.en}\n${p.d.en}`).join('\n\n');

const T = {
    intro: { ar: `أنا الرد الآلي لـ${facts.name.ar}.`, en: `I am the automated assistant of ${facts.name.en}.` },
    hello: { ar: 'أهلًا بحضرتك. أقدر أساعدك في الخدمات والباقات وحجز استشارة مجانية، أو أحولك لموظف.', en: 'Welcome. I can help with services, packages and booking a free consultation, or pass you to our team.' },
    human: { ar: `حاضر، هيكمل معاك حد من الفريق هنا في مواعيد العمل: ${facts.hours.ar}\nللاستعجال كلمنا على واتساب: ${facts.whatsapp}`, en: `Of course. One of our team will continue with you here during working hours: ${facts.hours.en}\nIf it is pressing, message us on WhatsApp: ${facts.whatsapp}` },
    lead: { ar: 'وصلنا رقمك، شكرًا لحضرتك. حد من الفريق هيراجع رسالتك ويتواصل معاك.', en: 'We received your number, thank you. One of our team will review your message and contact you.' },
    consult: { ar: `الاستشارة الأولى مجانية. اكتب هنا في رسالة واحدة: الاسم، ورقم الموبايل، ونوع نشاطك، وحد من الفريق هيتواصل معاك.\nأو ابعت على واتساب: ${facts.whatsapp}`, en: `The first consultation is free. Send one message with your name, mobile number and type of business, and our team will contact you.\nOr message us on WhatsApp: ${facts.whatsapp}` },
    packages: { ar: `${list('ar')}\n\nالسعر النهائي بيتحدد حسب المطلوب.\nالتفاصيل: ${facts.site}/pages/packages.html`, en: `${list('en')}\n\nThe final price depends on what you need.\nDetails: ${facts.site}/en/pages/packages.html` },
    services: { ar: 'اختار الخدمة اللي تهمك وأبعتلك تفاصيلها.', en: 'Pick a service and I will send you the details.' },
    hours: { ar: `مواعيد العمل: ${facts.hours.ar}`, en: `Working hours: ${facts.hours.en}` },
    location: { ar: `مقرنا في ${facts.location.ar}. لو حابب تقابل الفريق، نسق الموعد الأول على واتساب: ${facts.whatsapp}`, en: `We are based in ${facts.location.en}. To meet the team, please arrange a time first on WhatsApp: ${facts.whatsapp}` },
    contact: { ar: `الموبايل: ${facts.phone}\nواتساب: ${facts.whatsapp}\nالإيميل: ${facts.email}`, en: `Phone: ${facts.phone}\nWhatsApp: ${facts.whatsapp}\nEmail: ${facts.email}` },
    work: { ar: `نماذج من أعمالنا: ${facts.site}/pages/portfolio.html`, en: `Some of our work: ${facts.site}/pages/portfolio.html` },
    thanks: { ar: 'العفو، تحت أمر حضرتك.', en: 'You are welcome.' },
    unknown: { ar: 'مش متأكد إني فهمت طلبك. اختار من القائمة، أو اكتب "موظف" ويكمل معاك حد من الفريق.', en: 'I am not sure I understood. Pick an option, or write "agent" to talk to our team.' },
    file: { ar: 'وصل الملف. الرد الآلي مش بيقرا الملفات، فهيشوفها حد من الفريق. ولو عندك استفسار تاني اختار من القائمة.', en: 'We received the file. The automated assistant does not read files, so our team will look at it. For anything else, pick an option.' }
};

const BUTTONS = {
    SERVICES: { ar: 'الخدمات', en: 'Services' }, PACKAGES: { ar: 'الباقات والأسعار', en: 'Packages and prices' }, CONSULT: { ar: 'استشارة مجانية', en: 'Free consultation' },
    WORK: { ar: 'أعمالنا', en: 'Our work' }, CONTACT: { ar: 'بيانات التواصل', en: 'Contact details' }, HUMAN: { ar: 'كلم موظف', en: 'Talk to our team' }
};
const MENU = ['SERVICES', 'PACKAGES', 'CONSULT', 'WORK', 'CONTACT', 'HUMAN'];
const PHONE = /(?:^|\D)(?:(?:\+?20|0020)?0?1[0125]\d{8}|(?:\+?966|00966)?0?5\d{8})(?!\d)/;

function classify(text) {
    const t = norm(text);
    if (has(t, WORDS.human)) return 'human';
    if (PHONE.test(t.replace(/(\d) (?=\d)/g, '$1'))) return 'lead';
    if (has(t, WORDS.consult)) return 'consult';
    // السؤال عن خدمة محددة أدق من السؤال العام عن الأسعار
    const s = facts.services.find((x) => has(t, x.match));
    if (s) return `service:${s.id}`;
    for (const k of ['packages', 'hours', 'location', 'work', 'contact', 'services', 'thanks', 'hello']) if (has(t, WORDS[k])) return k;
    return 'unknown';
}

/** يرجع { intent, lang, text, buttons, handoff }. handoff = البوت يسكت وموظف يكمل. */
function reply({ text = '', payload = '', attachment = false, lang, first = false }) {
    const l = lang || (/[a-z]/i.test(text) && !/[\u0600-\u06FF]/.test(text) ? 'en' : 'ar');
    let intent;
    if (payload) {
        const [name] = payload.split('|');
        intent = name.startsWith('SERVICE_') ? `service:${name.slice(8)}` : ({ GET_STARTED: 'hello' }[name] || name.toLowerCase());
    } else intent = text.trim() ? classify(text) : attachment ? 'file' : 'unknown';

    const service = intent.startsWith('service:') && facts.services.find((s) => s.id === intent.slice(8));
    let keys = MENU;
    let body;
    if (service) {
        const price = has(norm(text), WORDS.packages) ? (l === 'ar' ? 'السعر بيتحدد حسب المطلوب، وعرض السعر بيوصلك بعد استشارة مجانية.\n' : 'The price depends on what you need. You get a quote after a free consultation.\n') : '';
        body = `${service.d[l]}\n${price}${l === 'ar' ? 'التفاصيل' : 'Details (Arabic)'}: ${facts.site}/pages/services/${service.page}.html`;
        keys = ['CONSULT', 'PACKAGES', 'SERVICES', 'HUMAN'];
    } else {
        if (intent === 'intro' || !Object.hasOwn(T, intent)) intent = 'unknown';
        body = T[intent][l];
        if (intent === 'packages') keys = ['CONSULT', 'SERVICES', 'HUMAN'];
    }
    const handoff = intent === 'human' || intent === 'lead';
    let buttons = handoff ? [] : keys.map((k) => ({ title: BUTTONS[k][l], payload: `${k}|${l}` }));
    if (intent === 'services') buttons = [...facts.services.map((s) => ({ title: s.name[l], payload: `SERVICE_${s.id}|${l}` })), { title: BUTTONS.HUMAN[l], payload: `HUMAN|${l}` }];
    if (first) body = `${T.intro[l]}\n${body}`;
    return { intent, lang: l, text: body, buttons, handoff };
}

module.exports = { reply, classify, facts };
