const { start } = require('./src/bootstrap');
const { loadConfig } = require('./src/config');

let config;
try {
    config = loadConfig();
} catch (error) {
    console.error(`[API Gateway] ERRO FATAL: ${error.message}`);
    process.exit(1);
}

start(config)
    .then(({ shutdown }) => {
        process.once('SIGINT', shutdown);
        process.once('SIGTERM', shutdown);
    })
    .catch((error) => {
        console.error('[API Gateway] Falha ao iniciar o servidor:', error.message);
        process.exit(1);
    });
