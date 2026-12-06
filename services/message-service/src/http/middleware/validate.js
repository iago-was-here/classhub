const { validateChannelId, validateMessageText } = require('../../domain/validation');

/** Aceita o canal na rota (`:channelId`), no corpo ou na query (rotas legadas). */
function requireChannelId(req, res, next) {
    req.channelId = validateChannelId(req.params.channelId || req.body?.channelId || req.query.channelId);
    next();
}

function requireMessageText(req, res, next) {
    req.messageText = validateMessageText(req.body?.text);
    next();
}

module.exports = { requireChannelId, requireMessageText };
