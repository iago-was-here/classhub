ALTER TABLE messages
    ADD COLUMN IF NOT EXISTS lamport_timestamp BIGINT,
    ADD COLUMN IF NOT EXISTS instance_id VARCHAR(64);
