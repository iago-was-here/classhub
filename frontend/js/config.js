/**
 * Configuração da API do ClassHub
 * Gateway e rotas de autenticação
 */
// Usa o mesmo host da página: funciona em localhost e no servidor (ex.: EC2).
const API_HOST = window.location.hostname || 'localhost';
const GATEWAY_URL = `http://${API_HOST}:8080`;

const CONFIG = {
  // Endpoints configurados para comunicação direta com o API Gateway (porta 8080)
  GATEWAY_URL,
  NOTIFICATION_URL: `ws://${API_HOST}:8083`,
  ENDPOINTS: {
    CHECK: `${GATEWAY_URL}/api/auth/check`,
    CREATE_USER: `${GATEWAY_URL}/api/auth/create_user`,
    RESET_PASSWORD: `${GATEWAY_URL}/api/auth/reset_user_password`,
    RECOVER_PASSWORD: `${GATEWAY_URL}/api/auth/recover_password`
  },
  STORAGE_KEYS: {
    TOKEN: 'classhub_token',
    USER: 'classhub_user'
  }
};
