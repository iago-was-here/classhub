/**
 * Configuração da API do ClassHub
 * Gateway e rotas de autenticação
 */
// Usa o mesmo host da página: funciona em localhost e no servidor (ex.: EC2).
// Acessado pela porta 3000, fala direto com o gateway (8080) e o WebSocket (8083).
// Acessado pelo proxy HTTPS (Caddy, porta 443), usa a mesma origem: /api e /ws.
const API_HOST = window.location.hostname || 'localhost';
const BEHIND_PROXY = window.location.port === '' && window.location.protocol !== 'file:';
const GATEWAY_URL = BEHIND_PROXY ? window.location.origin : `http://${API_HOST}:8080`;
const NOTIFICATION_URL = BEHIND_PROXY
  ? `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}`
  : `ws://${API_HOST}:8083`;

const CONFIG = {
  // Endpoints configurados para comunicação direta com o API Gateway (porta 8080)
  GATEWAY_URL,
  NOTIFICATION_URL,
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
