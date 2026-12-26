// رفع الوسائط الكبيرة من المتصفح مباشرة على أجزاء (Vercel يرفض أي طلب أكبر من 4.5 ميجا).
// حتى حد Cloudinary → Cloudinary، والأكبر → Google Drive الخاص بالمستخدم. الأصل لا يُضغط أبدًا.
// إنستجرام وحده يأخذ نسخة أصغر لو الأصل أكبر من حدوده.
(function () {
    const CHUNK = 10 * 1024 * 1024; // من مضاعفات 256 كيلو كما يشترط Drive
    const AUDIO_BITRATE = 192000;
    const IG_BYTES = 290e6;      // حد إنستجرام 300 ميجا
    const IG_BITRATE = 24e6;     // حده 25 ميجابت/ث
    const IG_WIDTH = 1920;
    const IG_SECONDS = 15 * 60;

    async function openVideo(file) {
        const m = await import('/vendor/mediabunny.min.js');
        const input = new m.Input({ source: new m.BlobSource(file), formats: m.ALL_FORMATS });
        const track = await input.getPrimaryVideoTrack();
        const duration = await input.computeDuration();
        if (!track || !duration) { input.dispose(); throw new Error('تعذرت قراءة ملف الفيديو.'); }
        return { m, input, track, duration };
    }

    // هل يحتاج إنستجرام نسخة خاصة؟
    async function instagramNeedsCopy(file) {
        const { input, track, duration } = await openVideo(file);
        const width = track.displayWidth;
        input.dispose();
        if (duration > IG_SECONDS) throw new Error('إنستجرام يقبل حتى 15 دقيقة فقط. ألغِ اختيار إنستجرام أو استخدم فيديو أقصر.');
        return file.size > IG_BYTES || file.size * 8 / duration > IG_BITRATE || width > IG_WIDTH;
    }

    async function instagramCopy(file, onProgress) {
        if (typeof VideoEncoder === 'undefined') throw new Error('متصفحك لا يستطيع تجهيز نسخة إنستجرام. استخدم Chrome أو Edge على الكمبيوتر.');
        let scale = 0.94;
        for (let attempt = 0; attempt < 3; attempt++, scale *= 0.85) {
            const { m, input, track, duration } = await openVideo(file);
            try {
                const bitrate = Math.floor(Math.min(20e6, IG_BYTES * scale * 8 / duration - AUDIO_BITRATE));
                const video = { codec: 'avc', bitrate, forceTranscode: true };
                const w = track.displayWidth, h = track.displayHeight;
                const k = Math.min(1, 1920 / Math.max(w, h));
                if (k < 1) Object.assign(video, { width: Math.round(w * k / 2) * 2, height: Math.round(h * k / 2) * 2, fit: 'contain' });
                const target = new m.BufferTarget();
                const output = new m.Output({ format: new m.Mp4OutputFormat({ fastStart: 'in-memory' }), target });
                const conversion = await m.Conversion.init({ input, output, video, audio: { codec: 'aac', bitrate: AUDIO_BITRATE } });
                const lost = conversion.discardedTracks.filter(d => ['video', 'audio'].includes(d.track.type));
                if (!conversion.isValid || lost.length) throw new Error('متصفحك لا يستطيع تجهيز نسخة إنستجرام. استخدم Chrome أو Edge على الكمبيوتر.');
                conversion.onProgress = onProgress;
                await conversion.execute();
                if (target.buffer.byteLength <= IG_BYTES) {
                    return new File([target.buffer], 'instagram-' + file.name.replace(/\.\w+$/, '') + '.mp4', { type: 'video/mp4' });
                }
            } finally {
                input.dispose();
            }
        }
        throw new Error('تعذر تجهيز نسخة إنستجرام بالحجم المسموح.');
    }

    function send(method, url, body, headers, onProgress) {
        return new Promise((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhr.open(method, url);
            Object.entries(headers).forEach(([k, v]) => xhr.setRequestHeader(k, v));
            xhr.timeout = 15 * 60 * 1000;
            xhr.upload.onprogress = e => onProgress && onProgress(e.loaded);
            xhr.onload = () => {
                let data = null;
                try { data = JSON.parse(xhr.responseText); } catch (e) { /* رد بدون محتوى */ }
                if (xhr.status === 308 || (xhr.status >= 200 && xhr.status < 300)) {
                    const range = xhr.status === 308 ? xhr.getResponseHeader('Range') : null;
                    return resolve({ status: xhr.status, data, received: range ? Number(range.split('-')[1]) + 1 : 0 });
                }
                const err = new Error('رفض التخزين الملف: ' + (data?.error?.message || xhr.status));
                err.final = xhr.status >= 400 && xhr.status < 500 && ![408, 420, 429].includes(xhr.status);
                reject(err);
            };
            xhr.onerror = xhr.ontimeout = () => reject(new Error('انقطع الاتصال أثناء رفع الملف.'));
            xhr.send(body);
        });
    }

    const pause = ms => new Promise(r => setTimeout(r, ms));

    async function toCloudinary(sign, file, onLoaded) {
        const id = 'sf-' + crypto.randomUUID();
        let result = null;
        for (let start = 0; start < file.size; start += CHUNK) {
            const end = Math.min(start + CHUNK, file.size);
            for (let attempt = 1; ; attempt++) {
                const form = new FormData();
                Object.entries(sign.fields).forEach(([k, v]) => form.append(k, v));
                form.append('file', file.slice(start, end), file.name);
                try {
                    const headers = { 'X-Unique-Upload-Id': id, 'Content-Range': `bytes ${start}-${end - 1}/${file.size}` };
                    result = (await send('POST', sign.uploadUrl, form, headers, n => onLoaded(start + n))).data;
                    break;
                } catch (e) {
                    if (e.final || attempt >= 4) throw e;
                    await pause(attempt * 3000);
                }
            }
        }
        if (!result?.secure_url) throw new Error('لم يكتمل رفع الملف.');
        return { url: result.secure_url, type: file.type, width: result.width, height: result.height };
    }

    async function toDrive(sign, file, onLoaded) {
        let start = 0, failures = 0;
        while (start < file.size) {
            const end = Math.min(start + CHUNK, file.size);
            try {
                const r = await send('PUT', sign.uploadUrl, file.slice(start, end), { 'Content-Range': `bytes ${start}-${end - 1}/${file.size}` }, n => onLoaded(start + n));
                if (r.data?.id) return { driveId: r.data.id };
                start = r.received || end;
                failures = 0;
            } catch (e) {
                if (e.final || ++failures > 5) throw e;
                await pause(failures * 3000);
                // نسأل Drive وصل لفين ونكمل من عنده
                const r = await send('PUT', sign.uploadUrl, null, { 'Content-Range': `bytes */${file.size}` }).catch(() => null);
                if (r?.data?.id) return { driveId: r.data.id };
                if (r) start = r.received;
            }
        }
        throw new Error('لم يكتمل رفع الملف.');
    }

    async function store(file, { headers, cloudinary, onStatus, label }) {
        const isVideo = file.type.startsWith('video/');
        const sign = async useDrive => {
            const res = await fetch('/api/media/sign', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...(await headers()) },
                body: JSON.stringify({ kind: isVideo ? 'video' : 'image', name: file.name, type: file.type, size: file.size, userCloudinary: cloudinary, useDrive })
            });
            const data = await res.json();
            if (!data.success) throw new Error(data.message);
            return data;
        };
        const onLoaded = n => onStatus(`${label} ${Math.min(99, Math.round(n / file.size * 100))}%`);
        const first = await sign(false);
        if (first.target === 'drive') return toDrive(first, file, onLoaded);
        try {
            return await toCloudinary(first, file, onLoaded);
        } catch (e) {
            // Cloudinary تعطل: ننتقل إلى Drive لو كان مربوطًا
            const backup = isVideo ? await sign(true).catch(() => null) : null;
            if (!backup) throw e;
            console.warn('Cloudinary → Drive:', e.message);
            return toDrive(backup, file, onLoaded);
        }
    }

    // يرجع حقول النموذج التي يستلمها السيرفر بدل الملف
    async function upload(file, options) {
        const { forInstagram, onStatus } = options;
        const isVideo = file.type.startsWith('video/');
        let small = null;
        if (isVideo && forInstagram && await instagramNeedsCopy(file)) {
            small = await instagramCopy(file, p => onStatus(`جاري تجهيز نسخة إنستجرام ${Math.round(p * 100)}%`));
        }
        const main = await store(file, { ...options, label: isVideo ? 'جاري رفع الفيديو الأصلي' : 'جاري رفع الصورة' });
        const fields = { mediaType: file.type, mediaWidth: main.width || '', mediaHeight: main.height || '' };
        Object.assign(fields, main.driveId ? { mediaDriveId: main.driveId } : { mediaUrl: main.url });
        if (small) {
            const ig = await store(small, { ...options, label: 'جاري رفع نسخة إنستجرام' });
            Object.assign(fields, ig.driveId ? { instagramDriveId: ig.driveId } : { instagramMediaUrl: ig.url });
        }
        return fields;
    }

    window.mediaUpload = { upload, instagramNeedsCopy, instagramCopy };
})();
