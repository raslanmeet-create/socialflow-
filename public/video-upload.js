// رفع الوسائط الكبيرة من المتصفح إلى Cloudinary مباشرة على أجزاء (Vercel يرفض أي طلب أكبر من 4.5 ميجا)،
// مع ضغط الفيديو داخل المتصفح لو كان أكبر من حد حساب Cloudinary.
(function () {
    const CHUNK = 10 * 1024 * 1024;
    const MB = 1024 * 1024;
    const AUDIO_BITRATE = 192000;

    async function compress(file, maxBytes, onProgress) {
        const m = await import('/vendor/mediabunny.min.js');
        if (typeof VideoEncoder === 'undefined') throw new Error('متصفحك لا يدعم ضغط الفيديو. استخدم Chrome أو Edge على الكمبيوتر.');
        let scale = 0.92;
        for (let attempt = 0; attempt < 3; attempt++, scale *= 0.8) {
            const input = new m.Input({ source: new m.BlobSource(file), formats: m.ALL_FORMATS });
            try {
                const duration = await input.computeDuration();
                const track = await input.getPrimaryVideoTrack();
                if (!track || !duration) throw new Error('تعذرت قراءة ملف الفيديو.');
                const bitrate = Math.floor(Math.min(12e6, maxBytes * scale * 8 / duration - AUDIO_BITRATE));
                if (bitrate < 700000) throw new Error('الفيديو طويل جدًا على حد Cloudinary المجاني. قصّره أو ارفع نسخة أصغر.');
                const video = { codec: 'avc', bitrate, forceTranscode: true };
                // جودة أوضح بأبعاد أصغر لما المتاح من البيانات قليل
                const longLimit = bitrate < 2500000 ? 1280 : 1920;
                const w = track.displayWidth, h = track.displayHeight;
                if (Math.max(w, h) > longLimit) {
                    const k = longLimit / Math.max(w, h);
                    Object.assign(video, { width: Math.round(w * k / 2) * 2, height: Math.round(h * k / 2) * 2, fit: 'contain' });
                }
                const target = new m.BufferTarget();
                const output = new m.Output({ format: new m.Mp4OutputFormat({ fastStart: 'in-memory' }), target });
                const conversion = await m.Conversion.init({ input, output, video, audio: { codec: 'aac', bitrate: AUDIO_BITRATE } });
                const lost = conversion.discardedTracks.filter(d => d.reason !== 'discarded_by_user' && ['video', 'audio'].includes(d.track.type));
                if (!conversion.isValid || lost.length) throw new Error('متصفحك لا يستطيع ضغط هذا الفيديو. جرّب Chrome على الكمبيوتر أو ارفع نسخة MP4 أصغر.');
                conversion.onProgress = p => onProgress(p);
                await conversion.execute();
                if (target.buffer.byteLength <= maxBytes) {
                    return new File([target.buffer], file.name.replace(/\.\w+$/, '') + '.mp4', { type: 'video/mp4' });
                }
            } finally {
                input.dispose();
            }
        }
        throw new Error('لم نستطع ضغط الفيديو للحجم المسموح.');
    }

    function sendChunk(url, form, headers, onProgress) {
        return new Promise((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhr.open('POST', url);
            Object.entries(headers).forEach(([k, v]) => xhr.setRequestHeader(k, v));
            xhr.timeout = 15 * 60 * 1000;
            xhr.upload.onprogress = e => onProgress(e.loaded);
            xhr.onload = () => {
                let body = null;
                try { body = JSON.parse(xhr.responseText); } catch (e) { /* رد غير متوقع */ }
                if (xhr.status >= 200 && xhr.status < 300 && body) return resolve(body);
                const err = new Error('رفض Cloudinary الملف: ' + (body?.error?.message || xhr.status));
                err.final = xhr.status >= 400 && xhr.status < 500 && ![408, 420, 429].includes(xhr.status);
                reject(err);
            };
            xhr.onerror = xhr.ontimeout = () => reject(new Error('انقطع الاتصال أثناء رفع الملف.'));
            xhr.send(form);
        });
    }

    // يرجع { url, type, width, height }
    async function upload(file, { headers, cloudinary, onStatus }) {
        const isVideo = file.type.startsWith('video/');
        const signRes = await fetch('/api/media/sign', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...headers },
            body: JSON.stringify({ kind: isVideo ? 'video' : 'image', userCloudinary: cloudinary })
        });
        const sign = await signRes.json();
        if (!sign.success) throw new Error(sign.message);

        let ready = file;
        if (file.size > sign.maxBytes) {
            const limit = Math.round(sign.maxBytes / MB);
            if (!isVideo) throw new Error(`الصورة أكبر من الحد (${limit} ميجا).`);
            ready = await compress(file, sign.maxBytes, p => onStatus(`جاري ضغط الفيديو ${Math.round(p * 100)}%`));
        }

        const id = 'sf-' + crypto.randomUUID();
        let result = null;
        for (let start = 0; start < ready.size; start += CHUNK) {
            const end = Math.min(start + CHUNK, ready.size);
            for (let attempt = 1; ; attempt++) {
                const form = new FormData();
                Object.entries(sign.fields).forEach(([k, v]) => form.append(k, v));
                form.append('file', ready.slice(start, end), ready.name);
                try {
                    result = await sendChunk(sign.uploadUrl, form, {
                        'X-Unique-Upload-Id': id,
                        'Content-Range': `bytes ${start}-${end - 1}/${ready.size}`
                    }, loaded => onStatus(`جاري رفع الملف ${Math.min(99, Math.round((start + loaded) / ready.size * 100))}%`));
                    break;
                } catch (e) {
                    if (e.final || attempt >= 4) throw e;
                    await new Promise(r => setTimeout(r, attempt * 3000));
                }
            }
        }
        if (!result?.secure_url) throw new Error('لم يكتمل رفع الملف.');
        return { url: result.secure_url, type: ready.type, width: result.width, height: result.height };
    }

    window.mediaUpload = { upload, compress };
})();
