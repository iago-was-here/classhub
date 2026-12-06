const { start } = require('./src/bootstrap');
const { loadConfig } = require('./src/config');

let config;
try {
    config = loadConfig();
} catch (error) {
    console.error(`[Auth Service] ERRO FATAL: ${error.message}`);
    process.exit(1);
}

start(config)
    .then(({ shutdown }) => {
        process.once('SIGINT', shutdown);
        process.once('SIGTERM', shutdown);
    })
    .catch((error) => {
        console.error('[Auth Service] Falha ao preparar esquema do banco:', error.message);
        process.exit(1);
    });
