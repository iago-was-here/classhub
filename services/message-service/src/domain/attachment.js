/**
 * Regras de anexos: tamanho máximo, extensões permitidas e nome de arquivo
 * seguro. O tipo MIME vem da extensão (nunca do cliente).
 */
const path = require('node:path');
const {
    PayloadTooLargeError,
    UnsupportedMediaTypeError,
    ValidationError
} = require('./errors');
const { isValidChannelId } = require('./validation');

const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
const MAX_FILENAME_LENGTH = 200;
const MAX_CAPTION_LENGTH = 1000;

const ALLOWED_TYPES = Object.freeze({
    pdf: 'application/pdf',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    txt: 'text/plain',
    md: 'text/markdown',
    zip: 'application/zip',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
});

/** Remove diretórios, caracteres de controle e aspas; limita o tamanho mantendo a extensão. */
function sanitizeFilename(rawFilename) {
    const base = path.posix.basename(String(rawFilename ?? '').replace(/\\/g, '/'));
    let filename = base.replace(/[\u0000-\u001f\u007f"<>|]/g, '').replace(/\s+/g, ' ').trim();
    if (filename.length > MAX_FILENAME_LENGTH) {
        const extension = path.extname(filename).slice(0, 16);
        filename = filename.slice(0, MAX_FILENAME_LENGTH - extension.length) + extension;
    }
    if (!filename || filename === '.' || filename === '..') {
        throw new ValidationError('Nome de arquivo inválido ou ausente');
    }
    return filename;
}

function validateCaption(rawCaption) {
    const caption = typeof rawCaption === 'string' ? rawCaption.trim() : '';
    if (caption.length > MAX_CAPTION_LENGTH) {
        throw new ValidationError(`A legenda deve ter no máximo ${MAX_CAPTION_LENGTH} caracteres`);
    }
    return caption;
}

/** Valida o arquivo enviado e devolve os metadados normalizados. */
function validateAttachment({ filename: rawFilename, data }) {
    const filename = sanitizeFilename(rawFilename);
    if (!Buffer.isBuffer(data) || data.length === 0) {
        throw new ValidationError('Envie o conteúdo do arquivo no corpo da requisição');
    }
    if (data.length > MAX_ATTACHMENT_BYTES) {
        throw new PayloadTooLargeError(`O arquivo deve ter no máximo ${MAX_ATTACHMENT_BYTES / (1024 * 1024)} MB`);
    }
    const extension = path.extname(filename).slice(1).toLowerCase();
    const mimeType = ALLOWED_TYPES[extension];
    if (!mimeType) {
        throw new UnsupportedMediaTypeError(
            `Tipo de arquivo não permitido (use ${Object.keys(ALLOWED_TYPES).join(', ')})`
        );
    }
    return { filename, mimeType, size: data.length };
}

function validateAttachmentId(attachmentId) {
    if (!isValidChannelId(attachmentId)) {
        throw new ValidationError('ID de anexo inválido');
    }
    return attachmentId;
}

/** Content-Disposition com fallback ASCII e nome UTF-8 (RFC 6266 / 5987). */
function contentDisposition(filename) {
    const asciiFallback = filename.replace(/[^\x20-\x7e]/g, '_').replace(/[\\"]/g, '_');
    return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

module.exports = {
    ALLOWED_TYPES,
    MAX_ATTACHMENT_BYTES,
    contentDisposition,
    sanitizeFilename,
    validateAttachment,
    validateAttachmentId,
    validateCaption
};
