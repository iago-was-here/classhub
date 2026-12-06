-- Tipo da mensagem: 'announcement' (aviso) só pode ser publicado por professores e admins.
ALTER TABLE messages
    ADD COLUMN IF NOT EXISTS kind VARCHAR(20) NOT NULL DEFAULT 'message';

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'messages_kind_check') THEN
        ALTER TABLE messages
            ADD CONSTRAINT messages_kind_check CHECK (kind IN ('message', 'announcement'));
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS messages_channel_announcements_idx
    ON messages (channel_id, created_at DESC, id DESC)
    WHERE kind = 'announcement';
