-- جداول شات بوت ماسنجر. تتشغل مرة واحدة قبل الإطلاق: Supabase -> SQL Editor -> Run
-- لا يحفظ نص الرسائل ولا أسماء أو أرقام العملاء.
CREATE TABLE IF NOT EXISTS public.chatbot_threads (
    psid TEXT PRIMARY KEY,
    last_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    paused_until TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS public.chatbot_messages (
    mid TEXT PRIMARY KEY,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.chatbot_threads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chatbot_messages ENABLE ROW LEVEL SECURITY;
