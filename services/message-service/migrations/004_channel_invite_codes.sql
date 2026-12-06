-- Código de convite por canal: alunos e professores só entram com o código.
ALTER TABLE channels
    ADD COLUMN IF NOT EXISTS invite_code VARCHAR(16);

UPDATE channels
SET invite_code = UPPER(SUBSTRING(MD5(RANDOM()::text || id::text) FROM 1 FOR 8))
WHERE invite_code IS NULL;

ALTER TABLE channels
    ALTER COLUMN invite_code SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS channels_invite_code_key
    ON channels (invite_code);
