/** Conversão de linhas do PostgreSQL (snake_case) para objetos da API (camelCase). */
function mapMessage(row) {
    return {
        id: row.id,
        channelId: row.channel_id,
        authorId: row.user_id,
        author: row.author || null,
        text: row.text,
        kind: row.kind || 'message',
        lamportTimestamp: row.lamport_timestamp != null ? Number(row.lamport_timestamp) : null,
        instanceId: row.instance_id || null,
        attachment: row.attachment_id
            ? {
                id: row.attachment_id,
                filename: row.attachment_filename,
                mimeType: row.attachment_mime_type,
                size: Number(row.attachment_size)
            }
            : null,
        createdAt: row.created_at
    };
}

function mapChannel(row) {
    return {
        id: row.id,
        name: row.name,
        description: row.description,
        createdBy: row.created_by,
        createdAt: row.created_at,
        memberCount: Number(row.member_count || 0),
        isMember: Boolean(row.is_member),
        inviteCode: row.invite_code || null
    };
}

module.exports = { mapMessage, mapChannel };
