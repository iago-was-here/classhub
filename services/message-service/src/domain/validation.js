/**
 * Regras de validação de entrada do domínio (sem dependência de Express).
 * Cada função devolve o valor normalizado ou lança ValidationError.
 */
const { ValidationError } = require('./errors');

const MAX_MESSAGE_LENGTH = 5000;
const MAX_CHANNEL_NAME_LENGTH = 120;
const MAX_CHANNEL_DESCRIPTION_LENGTH = 1000;
const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 100;
const MESSAGE_KINDS = Object.freeze(['message', 'announcement']);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function trimmedString(value) {
    return typeof value === 'string' ? value.trim() : '';
}

function isValidChannelId(channelId) {
    return typeof channelId === 'string' && UUID_PATTERN.test(channelId);
}

function validateChannelId(channelId) {
    if (!isValidChannelId(channelId)) {
        throw new ValidationError('ID de canal inválido ou ausente');
    }
    return channelId;
}

function validateMessageText(rawText) {
    const text = trimmedString(rawText);
    if (!text || text.length > MAX_MESSAGE_LENGTH) {
        throw new ValidationError(`A mensagem deve conter entre 1 e ${MAX_MESSAGE_LENGTH} caracteres`);
    }
    return text;
}

/** Tipo da mensagem: ausente vira 'message'; 'announcement' é um aviso. */
function validateMessageKind(rawKind) {
    if (rawKind === undefined || rawKind === null || rawKind === '') return 'message';
    if (!MESSAGE_KINDS.includes(rawKind)) {
        throw new ValidationError(`Tipo de mensagem inválido (use ${MESSAGE_KINDS.join(' ou ')})`);
    }
    return rawKind;
}

/** Filtro opcional do histórico por tipo; null quando ausente. */
function parseMessageKindFilter(rawKind) {
    return rawKind === undefined || rawKind === '' ? null : validateMessageKind(rawKind);
}

function validateChannelInput({ name: rawName, description: rawDescription } = {}) {
    const name = trimmedString(rawName);
    const description = trimmedString(rawDescription);
    if (!name || name.length > MAX_CHANNEL_NAME_LENGTH || description.length > MAX_CHANNEL_DESCRIPTION_LENGTH) {
        throw new ValidationError(
            `Nome do canal (1 a ${MAX_CHANNEL_NAME_LENGTH} caracteres) e descrição (até ${MAX_CHANNEL_DESCRIPTION_LENGTH} caracteres) inválidos`
        );
    }
    return { name, description };
}

function parsePagination({ limit: rawLimit, before: rawBefore } = {}) {
    const parsedLimit = Number(rawLimit || DEFAULT_PAGE_SIZE);
    const limit = Number.isInteger(parsedLimit)
        ? Math.min(Math.max(parsedLimit, 1), MAX_PAGE_SIZE)
        : DEFAULT_PAGE_SIZE;
    const before = rawBefore || null;
    if (before && Number.isNaN(Date.parse(before))) {
        throw new ValidationError('Cursor de paginação inválido');
    }
    return { limit, before };
}

module.exports = {
    MAX_MESSAGE_LENGTH,
    MESSAGE_KINDS,
    isValidChannelId,
    validateChannelId,
    validateMessageText,
    validateMessageKind,
    parseMessageKindFilter,
    validateChannelInput,
    parsePagination
};
