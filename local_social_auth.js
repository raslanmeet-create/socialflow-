// توقيع واعتماد منشورات X ولينكدإن المحلية.
// السيرفر يوقّع المنشور بعد التأكد من جلسة صاحب الموقع، والبوت المحلي لا ينشر أي منشور توقيعه غير مطابق.
const crypto = require('crypto');

const LOCAL_PLATFORMS = ['twitter', 'linkedin'];
const OWNER_EMAIL = 'raslan.meet@gmail.com';
const X_LIMIT = 280;
const LINKEDIN_LIMIT = 3000;

function localPlatformsOf(platforms) {
    return Array.isArray(platforms) ? LOCAL_PLATFORMS.filter(p => platforms.includes(p)) : [];
}

function captionFor(post, platform) {
    const custom = post.customCaptions && post.customCaptions[platform];
    return String(custom || post.content || '').trim();
}

// طول النص بطريقة حساب X: الرابط = 23، والإيموجي = 2، والعربي واللاتيني = 1
function xLength(text) {
    let total = 0;
    const rest = String(text || '').normalize('NFC').replace(/https?:\/\/\S+/gi, () => { total += 23; return ''; });
    for (const { segment } of new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(rest)) {
        if (/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(segment)) { total += 2; continue; }
        for (const ch of segment) {
            const c = ch.codePointAt(0);
            total += (c <= 4351 || (c >= 8192 && c <= 8205) || (c >= 8208 && c <= 8223) || (c >= 8242 && c <= 8247)) ? 1 : 2;
        }
    }
    return total;
}

// يرجع رسالة خطأ لو المنشور لا يصلح للمنصة، أو null
function validateLocalPost(post) {
    for (const p of localPlatformsOf(post.platforms)) {
        const text = captionFor(post, p);
        if (!text && !post.mediaUrl) return 'منشور X أو لينكدإن يحتاج نصًا أو صورة/فيديو.';
        if (p === 'twitter' && xLength(text) > X_LIMIT) {
            return `نص X طوله ${xLength(text)} والحد ${X_LIMIT}. فعّل «تخصيص نص لكل منصة» واكتب نصًا أقصر لـ X.`;
        }
        if (p === 'linkedin' && text.length > LINKEDIN_LIMIT) {
            return `نص لينكدإن طوله ${text.length} والحد ${LINKEDIN_LIMIT}.`;
        }
    }
    return null;
}

function signLocalPost(post, secret) {
    const payload = JSON.stringify([
        localPlatformsOf(post.platforms),
        captionFor(post, 'twitter'),
        captionFor(post, 'linkedin'),
        post.mediaUrl || null
    ]);
    return crypto.createHmac('sha256', 'socialflow-local:' + secret).update(payload).digest('hex');
}

function verifyLocalPost(post, secret) {
    if (!secret || typeof post.localSignature !== 'string') return false;
    const a = Buffer.from(post.localSignature);
    const b = Buffer.from(signLocalPost(post, secret));
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = { LOCAL_PLATFORMS, OWNER_EMAIL, localPlatformsOf, captionFor, xLength, validateLocalPost, signLocalPost, verifyLocalPost };
