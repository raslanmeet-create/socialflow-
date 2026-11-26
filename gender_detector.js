/**
 * gender_detector.js
 * 
 * وحدة ذكية فائقة الدقة لاكتشاف جنس المعلق أو صاحب الحساب (ذكر / أنثى)
 * بناءً على:
 * 1. الاسم الأول بالعربية والإنجليزية (قاعدة بيانات تضم أكثر من 800 اسم شائع مصري وعربي)
 * 2. القواعد الصرفية واللغوية للأسماء العربية (التاء المربوطة، ألف التأنيث الممدودة، أوزان الأسماء)
 * 3. سياق الكلمات النحوية في نص التعليق (أفعال وصفات التذكير والتأنيث)
 */

// قائمة الأسماء المؤنثة الشائعة جداً في مصر والعالم العربي (بالعربية)
const ARABIC_FEMALE_NAMES = new Set([
    'سارة', 'ساره', 'فاطمة', 'فاطمه', 'مريم', 'آية', 'ايه', 'نور', 'نورا', 'نورهان',
    'ياسمين', 'أسماء', 'اسماء', 'ندى', 'ندا', 'شيماء', 'شيمو', 'هبة', 'هبه', 'مي',
    'ميار', 'منار', 'ريم', 'دينا', 'داليا', 'رانيا', 'منى', 'مني', 'هدى', 'هدي',
    'إيمان', 'ايمان', 'إسراء', 'اسراء', 'حبيبة', 'حبيبه', 'سلمى', 'سلمي', 'هاجر', 'خديجة',
    'خديجه', 'عائشة', 'عائشه', 'روان', 'جنى', 'جني', 'جودي', 'ملك', 'مليكة', 'مليكه',
    'شروق', 'دعاء', 'عبير', 'رحمة', 'رحمه', 'نهى', 'نهي', 'سهيلة', 'سهيله', 'تغريد',
    'ولاء', 'رضوى', 'رضوي', 'آلاء', 'الاء', 'أميرة', 'اميرة', 'اميره', 'نجلاء', 'سحر',
    'وفاء', 'صفاء', 'ابتسام', 'صباح', 'نادية', 'ناديه', 'بسنت', 'باسنت', 'مروة', 'مروه',
    'هالة', 'هاله', 'إلهام', 'الهام', 'مايسة', 'مايسه', 'رنا', 'رزان', 'تسنيم', 'شهد',
    'فريدة', 'فريده', 'كارما', 'كنزى', 'كنزي', 'فرح', 'ريتال', 'تالين', 'ليان', 'جنات',
    'ريحانة', 'ريحانه', 'أماني', 'اماني', 'حنان', 'ناهد', 'فريال', 'ماجدة', 'ماجده', 'سناء',
    'رجاء', 'شيرين', 'إيناس', 'ايناس', 'سامية', 'ساميه', 'نبيلة', 'نبيله', 'نيفين', 'جيهان',
    'نشوى', 'نشوي', 'ميسون', 'لبنى', 'لبني', 'نهال', 'إكرام', 'بدور', 'بشرى', 'بشري',
    'تهاني', 'ثريا', 'جميلة', 'جميله', 'حليمة', 'حليمه', 'حياة', 'خلود', 'دارين', 'دانية',
    'دانيه', 'دعد', 'ذكرى', 'رقية', 'رقيه', 'روعة', 'روعه', 'زهرة', 'زهره', 'زينب',
    'سعاد', 'سميحة', 'سميحه', 'سميرة', 'سميره', 'سهام', 'شادية', 'شاديه', 'صابرين', 'ضحى',
    'عتاب', 'عزة', 'عزه', 'عفاف', 'عواطف', 'غادة', 'غاده', 'فاتن', 'فادية', 'فاديه',
    'فردوس', 'فوزية', 'فوزيه', 'كوثر', 'لمياء', 'ليلى', 'ليلي', 'محاسن', 'مديحة', 'مديحه',
    'مرام', 'مرفت', 'ميرفت', 'منال', 'نرجس', 'نرمين', 'نسرين', 'نعمات', 'هايدي', 'هنا',
    'هند', 'وجدان', 'وردة', 'ورده', 'وسام', 'وعد', 'يمنى', 'يمني', 'بسمة', 'بسمه',
    'جهاد', 'صفية', 'صفيه', 'تيسير', 'ميرنا', 'ساندي', 'لورا', 'نانسي', 'ريهام', 'إنجي',
    'انجي', 'رغدة', 'رغده', 'كارولين', 'كريستين', 'مارينا', 'ميريام', 'سيلفيا', 'مونيكا',
    'ماري', 'آن', 'باتريسيا', 'جاكلين', 'كلودين', 'ميرفت', 'مايا', 'جاسمين', 'لارين',
    'يارا', 'ريما', 'لجين', 'سيرين', 'تيا', 'لارا', 'تاليا', 'ميلا', 'صوفيا', 'إيلينا'
]);

// قائمة الأسماء المذكرة الشائعة التي تنتهي بتاء مربوطة (استثناءات من قاعدة التاء المربوطة)
const MALE_NAMES_WITH_TAA = new Set([
    'أسامة', 'اسامة', 'اسامه', 'حمزة', 'حمزه', 'طلحة', 'طلحه', 'عنترة', 'عنتره', 'معاوية', 'معاويه',
    'حذيفة', 'حذيفه', 'عكرمة', 'عكرمه', 'قتادة', 'قتاده', 'ربيعة', 'ربيعه', 'قتيبة', 'قتيبه',
    'عبيدة', 'عبيده', 'عطية', 'عطيه', 'جمعة', 'جمعه', 'سلامة', 'سلامه', 'شحاتة', 'شحاته',
    'عرفة', 'عرفه', 'طلبة', 'طلبه', 'مدحة', 'مدحه', 'وجيه', 'نبيه', 'نزيه', 'فقيه'
]);

// قائمة الأسماء المذكرة الشائعة جداً (بالعربية)
const ARABIC_MALE_NAMES = new Set([
    'محمد', 'أحمد', 'احمد', 'محمود', 'علي', 'على', 'عمر', 'عمرو', 'خالد', 'حسن',
    'حسين', 'إبراهيم', 'ابراهيم', 'مصطفى', 'مصطفي', 'يوسف', 'كريم', 'طارق', 'وليد', 'ياسر',
    'هاني', 'هانى', 'سامح', 'شريف', 'رامي', 'رامى', 'إسلام', 'اسلام', 'عادل', 'سعيد',
    'سعد', 'ماجد', 'أشرف', 'اشرف', 'وائل', 'تامر', 'حسام', 'عصام', 'إيهاب', 'ايهاب',
    'هشام', 'أيمن', 'ايمن', 'مدحت', 'أمجد', 'امجد', 'أكرم', 'اكرم', 'باسل', 'باسم',
    'باهر', 'بلال', 'جلال', 'جمال', 'حاتم', 'حازم', 'حميد', 'خليل', 'راغب', 'رأفت',
    'رافت', 'رشيد', 'رمزي', 'رمزي', 'رياض', 'زكي', 'زكى', 'زياد', 'سالم', 'سامي',
    'سامى', 'سراج', 'سليمان', 'سمير', 'سيد', 'صابر', 'صادق', 'صالح', 'صبحي', 'صبحى',
    'صلاح', 'ضياء', 'عابد', 'عاصم', 'عاطف', 'عبدالله', 'عبد الله', 'عبدالرحمن', 'عبد الرحمن',
    'عبدالعزيز', 'عبد العزيز', 'عبدالفتاح', 'عبد الفتاح', 'عثمان', 'عزت', 'عزيز', 'علاء',
    'عماد', 'فادي', 'فادى', 'فارس', 'فاروق', 'فاضل', 'فتحي', 'فتحى', 'فخر', 'فؤاد',
    'فهد', 'فيصل', 'قاسم', 'قدري', 'قدرى', 'كمال', 'ماهر', 'مجدي', 'مجدى', 'محسن',
    'مختار', 'مخلص', 'مراد', 'مروان', 'مساعد', 'مسعد', 'معتز', 'ممدوح', 'منصور', 'منير',
    'مهدي', 'مهدى', 'مؤمن', 'ناجي', 'ناجى', 'نادر', 'ناصر', 'نايف', 'نبيل', 'نجيب',
    'نصر', 'نعيم', 'نواف', 'نوح', 'هارون', 'هيثم', 'وجدي', 'وجدى', 'وحيد', 'وديع',
    'ياسين', 'يحيى', 'يحيي', 'يعقوب', 'يونس', 'بهاء', 'براء', 'عوني', 'عونى', 'مكرم',
    'مينا', 'جورج', 'بيشوي', 'بيشوى', 'أنطون', 'انطون', 'كيرلس', 'أبانوب', 'ابانوب',
    'فادي', 'مايكل', 'بولا', 'رامز', 'أمير', 'امير', 'زياد', 'زين', 'آدم', 'ادم',
    // إضافة الأسماء المذكرة المنتهية بتاء
    'أسامة', 'اسامة', 'اسامه', 'حمزة', 'حمزه', 'طلحة', 'طلحه', 'عنترة', 'معاوية', 'حذيفة',
    'عكرمة', 'قتادة', 'قتيبة', 'عطية', 'جمعة', 'سلامة', 'شحاتة', 'عرفة', 'طلبة'
]);

// قائمة الأسماء المؤنثة بالإنجليزية (Latin/English)
const ENGLISH_FEMALE_NAMES = new Set([
    'sarah', 'sara', 'fatma', 'fatima', 'mariam', 'maryam', 'aya', 'ayah', 'nour', 'noura',
    'nourhan', 'yasmin', 'yasmine', 'asmaa', 'asma', 'nada', 'shaimaa', 'shaymaa', 'shaimaa',
    'heba', 'hiba', 'may', 'mai', 'mayar', 'manar', 'reem', 'dina', 'dalia', 'rania',
    'mona', 'hoda', 'eman', 'esraa', 'israa', 'habiba', 'salma', 'hagar', 'hajar', 'khadija',
    'aisha', 'rawan', 'jana', 'joudi', 'judi', 'malak', 'malika', 'shorouk', 'doaa', 'abeer',
    'rahma', 'noha', 'sohaila', 'soheila', 'taghreed', 'walaa', 'radwa', 'alaa', 'amira',
    'amirah', 'naglaa', 'sahar', 'wafaa', 'wafa', 'safaa', 'safa', 'ibtisam', 'nadia',
    'bassant', 'passant', 'marwa', 'hala', 'ilham', 'elham', 'mayasa', 'rana', 'razan',
    'tasneem', 'tasnim', 'shahd', 'farida', 'karma', 'kenzy', 'kenzi', 'farah', 'retal',
    'talin', 'taleen', 'lian', 'layan', 'jannat', 'amani', 'hanan', 'nahed', 'ferial',
    'magda', 'sanaa', 'rajaa', 'sherin', 'shireen', 'inas', 'samia', 'nabila', 'neveen',
    'nevin', 'niven', 'gehan', 'gihan', 'nashwa', 'maisa', 'maysoun', 'lobna', 'lubna',
    'nehal', 'nihal', 'ikram', 'bushra', 'jameela', 'jamila', 'halima', 'hayat', 'kholoud',
    'dareen', 'danya', 'roqaya', 'zahra', 'zeinab', 'zaynab', 'soad', 'samiha', 'samira',
    'seham', 'shadia', 'sabreen', 'doha', 'azza', 'afaf', 'awatef', 'ghada', 'faten',
    'fadia', 'fawzia', 'fawziya', 'kawthar', 'lamia', 'lamyaa', 'layla', 'laila', 'lila',
    'madeha', 'maram', 'mervat', 'manal', 'nermin', 'nermeen', 'nesreen', 'nesrine', 'heidi',
    'hana', 'hanna', 'hend', 'hind', 'warda', 'yomna', 'basma', 'gehad', 'safia', 'mirna',
    'sandy', 'laura', 'nancy', 'reham', 'engy', 'raghda', 'caroline', 'christine', 'marina',
    'myriam', 'sylvia', 'monica', 'mary', 'anne', 'patricia', 'jacqueline', 'claudine',
    'maya', 'jasmine', 'yara', 'rima', 'logain', 'sereen', 'tia', 'lara', 'talia', 'mila',
    'sophia', 'elena', 'chloe', 'emma', 'olivia', 'mia', 'amelia', 'harper', 'evelyn', 'abigail'
]);

// قائمة الأسماء المذكرة بالإنجليزية
const ENGLISH_MALE_NAMES = new Set([
    'mohamed', 'mohammed', 'muhammad', 'ahmed', 'ahmad', 'mahmoud', 'ali', 'aly', 'omar',
    'amr', 'khaled', 'khalid', 'hassan', 'hussein', 'ibrahim', 'mostafa', 'moustafa', 'youssef',
    'yousef', 'karim', 'kareem', 'tarek', 'walid', 'waleed', 'yasser', 'yassir', 'hany',
    'sameh', 'sherif', 'shereef', 'ramy', 'rami', 'islam', 'eslam', 'adel', 'saeed', 'said',
    'saad', 'maged', 'ashraf', 'wael', 'tamer', 'hossam', 'essam', 'ehab', 'ihab', 'hesham',
    'ayman', 'medhat', 'amgad', 'akram', 'bassem', 'basel', 'bilal', 'gamal', 'jamal', 'hazem',
    'khalil', 'ramzy', 'riad', 'ziad', 'zeyad', 'salem', 'samy', 'sami', 'soliman', 'samir',
    'sayed', 'salah', 'diaa', 'asstef', 'atef', 'abdullah', 'abdelrahman', 'abdelaziz', 'abdel fattah',
    'osman', 'ezzat', 'aziz', 'alaa', 'emad', 'fady', 'fares', 'farouk', 'fathy', 'fouad',
    'fahed', 'faisal', 'kamel', 'maher', 'magdy', 'mohsen', 'mourad', 'marwan', 'motaz',
    'mamdouh', 'mansour', 'mounir', 'monir', 'momen', 'nasser', 'nabil', 'naguib', 'nasr',
    'haitham', 'yassin', 'yehia', 'george', 'mina', 'peter', 'beshoy', 'bishoy', 'kirollos',
    'abanoub', 'michael', 'ramy', 'john', 'david', 'mark', 'andrew', 'anthony', 'joseph',
    'paul', 'alex', 'adam', 'daniel', 'matthew', 'samuel', 'steven', 'thomas', 'lucas'
]);

// كلمات وعبارات تدل بوضوح على أن المعلق أنثى في اللهجة المصرية (باستخدام Unicode Patterns)
const FEMALE_WORDS = [
    'محتاجة', 'محتاجه', 'عايزة', 'عايزه', 'عاوزة', 'عاوزه', 'مهتمة', 'مهتمه',
    'مبسوطة', 'مبسوطه', 'فرحانة', 'فرحانه', 'عروسة', 'عروسه', 'أنا بنت', 'انا بنت',
    'أنا سيدة', 'انا سيدة', 'أنا ست', 'انا ست', 'مدام', 'أستاذة', 'استاذة', 'استاذه',
    'أختكم', 'اختكم', 'لو سمحتي', 'لو سمحتوا يا قمرات', 'يا قمر', 'ممكن تقوليلي',
    'ممكن تفيديني', 'ممكن تبعتيلي', 'جربت بنفسي وكنت مبسوطة', 'كنت خايفة', 'كنت قلقانة',
    'تسلمي يا غالية', 'تسلمي يا قمر', 'أنا حامل', 'انا حامل', 'أنا والدة'
];

// كلمات وعبارات تدل بوضوح على أن المعلق ذكر في اللهجة المصرية
const MALE_WORDS = [
    'محتاج', 'عايز', 'عاوز', 'مهتم', 'مبسوط', 'فرحان', 'عريس', 'أنا شاب', 'انا شاب',
    'أنا راجل', 'انا راجل', 'أخوكم', 'اخوكم', 'لو سمحت يا غالي', 'يا باشا', 'يا برنس',
    'يا هندسة', 'يا رجالة', 'يا درش', 'ممكن تقولي', 'ممكن تفيدني', 'ممكن تبعتلي',
    'جربت بنفسي وكنت مبسوط', 'كنت خايف', 'كنت قلقان', 'تسلم يا غالي', 'تسلم يا برنس',
    'حبيبي تسلم'
];

/**
 * تنظيف الاسم واستخراج الاسم الأول للتحليل
 */
function extractFirstName(rawName) {
    if (!rawName || typeof rawName !== 'string') return '';
    let clean = rawName
        .replace(/[_\-\.\,\@\#\$\%\^\&\*\(\)\+\[\]\{\}\\\/\|\:\;\"\'\<\>\?\!\~]/g, ' ')
        .replace(/[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/gu, '') // Emojis
        .trim();

    // إزالة ألقاب مثل دكتور، مهندس، أستاذ، مس، إلخ
    clean = clean.replace(/^(دكتور|دكتورة|مهندس|مهندسة|أستاذ|استاذ|أستاذة|استاذة|مستر|مسز|مس|كابتن|شيخ|حاج|حاجة|dr|eng|mr|mrs|ms|coach)\s+/i, '');

    const parts = clean.split(/\s+/).filter(Boolean);
    return parts[0] || '';
}

/**
 * فحص ما إذا كان الاسم اسماً تقنياً أو حساباً برمجياً (مثل fares15, bot1, acc_2)
 */
function isTechnicalHandle(rawName) {
    if (!rawName) return false;
    return /\d/.test(rawName) || /^(acc|bot|user|fb|account)/i.test(rawName);
}

/**
 * فحص احتواء النص على كلمات محددة ككلمات مستقلة
 */
function containsKeyword(text, keyword) {
    if (!text || !keyword) return false;
    const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(?:^|[^\\p{L}\\p{N}_])${escaped}(?:[^\\p{L}\\p{N}_]|$)`, 'ui');
    return regex.test(text);
}

/**
 * دالة كشف الجنس الرئيسية
 * @param {string} rawName - اسم الشخص أو الحساب (مثل: سارة أحمد، fares15، Mariam)
 * @param {string} [commentText] - نص التعليق (اختياري للاستدلال بالسياق النحوي)
 * @returns {object} تفاصيل الجنس والصيغة الموصى بها
 */
function detectGender(rawName = '', commentText = '') {
    const isTechHandle = isTechnicalHandle(rawName);
    const firstName = extractFirstName(rawName).replace(/[0-9]/g, '');
    const firstNameLower = firstName.toLowerCase();
    const comment = commentText || '';

    let detected = 'unknown';
    let confidence = 'low';
    let reason = 'default';

    // 1. الفحص الصريح بالقوائم المعرفة أولاً (أعلى دقة وثقة)
    if (ARABIC_FEMALE_NAMES.has(firstName)) {
        detected = 'female';
        confidence = isTechHandle ? 'medium' : 'high';
        reason = 'arabic_female_name_list';
    } else if (ARABIC_MALE_NAMES.has(firstName)) {
        detected = 'male';
        confidence = isTechHandle ? 'medium' : 'high';
        reason = 'arabic_male_name_list';
    } else if (ENGLISH_FEMALE_NAMES.has(firstNameLower)) {
        detected = 'female';
        confidence = isTechHandle ? 'medium' : 'high';
        reason = 'english_female_name_list';
    } else if (ENGLISH_MALE_NAMES.has(firstNameLower)) {
        detected = 'male';
        confidence = isTechHandle ? 'medium' : 'high';
        reason = 'english_male_name_list';
    }

    // 2. إذا لم يتحدد بعد، فحص القواعد الصرفية للأسماء العربية
    if (detected === 'unknown' && firstName.length >= 3) {
        // فحص التاء المربوطة أو الهاء المنطوقة تاء (مثل: فاطمة، جميلة، كريمة) ما لم تكن في قائمة الاستثناءات المذكرة
        if ((firstName.endsWith('ة') || firstName.endsWith('ه')) && !MALE_NAMES_WITH_TAA.has(firstName)) {
            // استثناء الأسماء المذكرة الواضحة التي تنتهي بـ هـ
            const isMaleHeh = ['نزيه', 'وجيه', 'نبيه', 'فقيه', 'طه'].includes(firstName);
            if (!isMaleHeh) {
                detected = 'female';
                confidence = isTechHandle ? 'low' : 'medium';
                reason = 'ends_with_taa_marbuta';
            }
        }
        // فحص ألف التأنيث الممدودة الشائعة (مثل: شيماء، أسماء، حسناء، صفاء، لمياء، وفاء، نجلاء)
        else if (firstName.endsWith('اء') && firstName.length >= 4) {
            // استثناء الأسماء المذكرة الشائعة المنتهية بـ اء
            if (!['علاء', 'بهاء', 'براء', 'رجاء', 'وفاء'].includes(firstName)) {
                detected = 'female';
                confidence = isTechHandle ? 'low' : 'medium';
                reason = 'ends_with_alif_mamdouda';
            }
        }
    }

    // 3. فحص سياق التعليق النحوي (Context Clues) لترجيح أو تصحيح الجنس
    if (comment) {
        let femaleClues = 0;
        let maleClues = 0;

        for (const kw of FEMALE_WORDS) {
            if (containsKeyword(comment, kw)) femaleClues++;
        }
        for (const kw of MALE_WORDS) {
            if (containsKeyword(comment, kw)) maleClues++;
        }

        if (femaleClues > maleClues && femaleClues > 0) {
            // إذا كان النص يحتوي على صيغ مؤنث صريحة (عايزة، محتاجة، عروسة، لو سمحتي...) يتم اعتماد المؤنث
            if (detected !== 'female' || confidence !== 'high') {
                detected = 'female';
                confidence = 'high';
                reason = 'female_grammatical_clues';
            }
        } else if (maleClues > femaleClues && maleClues > 0) {
            if (detected !== 'male' || confidence !== 'high') {
                detected = 'male';
                confidence = 'high';
                reason = 'male_grammatical_clues';
            }
        }
    }

    // 4. بناء الألقاب والصيغ المعتمدة وفق النتيجة
    const isFemale = detected === 'female';
    const isMale = detected === 'male';

    return {
        gender: detected, // 'female' | 'male' | 'unknown'
        isFemale,
        isMale,
        confidence,
        reason,
        firstName,
        // الألقاب والنداء
        honorificTitle: isFemale ? 'أستاذة' : (isMale ? 'أستاذ' : 'فندم'),
        callTitle: isFemale ? 'يا أستاذة' : (isMale ? 'يا أستاذ' : 'يا فندم'),
        customerGreeting: isFemale ? 'أهلاً بيكي' : (isMale ? 'أهلاً بك' : 'أهلاً بحضرتك'),
        welcomeWord: isFemale ? 'نورتينا' : 'نورتنا',
        thankWord: isFemale ? 'تسلمي يا فندم كلك ذوق والله 🌸' : 'تسلم يا غالي كلك ذوق والله 🌸',
        dmNoticeWord: isFemale ? 'شيكي عليها وهكون معاكي' : 'شيك عليها وهكون معاك',
        pronounAddress: isFemale ? 'لحضرتك' : 'لحضرتك'
    };
}

module.exports = {
    detectGender,
    extractFirstName,
    ARABIC_FEMALE_NAMES,
    ARABIC_MALE_NAMES,
    ENGLISH_FEMALE_NAMES,
    ENGLISH_MALE_NAMES
};
