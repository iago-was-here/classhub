const { start } = require('./src/bootstrap');
const { loadConfig } = require('./src/config');

start(loadConfig())
    .then(({ shutdown }) => {
        process.once('SIGINT', shutdown);
        process.once('SIGTERM', shutdown);
    })
    .catch((error) => {
        console.error('[Message Service] Falha ao iniciar:', error.message);
        process.exitCode = 1;
    });
