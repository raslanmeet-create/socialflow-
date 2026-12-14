-- منع تكرار الرد التلقائي على نفس التعليق (رد عام + رسالة خاصة)
-- شغّله مرة واحدة بس في Supabase: SQL Editor -> New query -> الصق -> Run
-- آمن لو اتشغّل أكتر من مرة.

CREATE TABLE IF NOT EXISTS public.auto_reply_processed (
    comment_id TEXT PRIMARY KEY,
    platform   TEXT,
    page_id    TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- الجدول ده للسيرفر بس (service_role)، ومقفول على أي حد تاني
ALTER TABLE public.auto_reply_processed ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS auto_reply_processed_created_at_idx
    ON public.auto_reply_processed (created_at);
