const GATEWAY_URL = window.location.origin;
const NOTIFICATION_URL = `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}`;

const CONFIG = {
  GATEWAY_URL,
  NOTIFICATION_URL,
  ENDPOINTS: {
    CHECK: `${GATEWAY_URL}/api/auth/check`,
    CREATE_USER: `${GATEWAY_URL}/api/auth/create_user`,
    RESET_PASSWORD: `${GATEWAY_URL}/api/auth/reset_user_password`,
    RECOVER_PASSWORD: `${GATEWAY_URL}/api/auth/recover_password`,
    WS_TICKET: `${GATEWAY_URL}/api/ws/ticket`
  },
  STORAGE_KEYS: {
    TOKEN: 'classhub_token',
    USER: 'classhub_user'
  }
};