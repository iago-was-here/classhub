-- Colunas usadas pelo Auth Service (papéis e recuperação de senha).
-- Idempotente: também está no database/init.sql e roda a cada inicialização.
ALTER TABLE users
    ADD COLUMN IF NOT EXISTS role VARCHAR(20) NOT NULL DEFAULT 'aluno',
    ADD COLUMN IF NOT EXISTS reset_token_hash TEXT,
    ADD COLUMN IF NOT EXISTS reset_token_expires_at TIMESTAMPTZ;
