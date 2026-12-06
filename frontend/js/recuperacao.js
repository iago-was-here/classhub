document.addEventListener('DOMContentLoaded', () => {
  const requestForm = document.getElementById('recuperacao-form');
  const resetForm = document.getElementById('redefinicao-form');
  const emailInput = document.getElementById('email');
  const tokenInput = document.getElementById('reset-token');
  const newPasswordInput = document.getElementById('new-password');
  const confirmNewPasswordInput = document.getElementById('confirm-new-password');
  const submitBtn = document.getElementById('btn-submit');
  const resetSubmitBtn = document.getElementById('btn-reset-submit');
  const alertBoxId = 'auth-alert';

  UIUtils.setupPasswordToggle('new-password', 'toggle-new-password');

  requestForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    UIUtils.hideAlert(alertBoxId);

    const email = emailInput.value.trim();
    if (!email || !UIUtils.isValidEmail(email)) {
      UIUtils.setFieldError(emailInput, document.getElementById('email-feedback'), 'Informe um e-mail cadastrado válido');
      UIUtils.showAlert(alertBoxId, 'Por favor, preencha o e-mail cadastrado corretamente.', 'danger');
      return;
    }
    UIUtils.setFieldError(emailInput, document.getElementById('email-feedback'), '');

    const defaultBtnHtml = '<i class="bi bi-key-fill me-2"></i> Solicitar token de recuperação';
    UIUtils.setLoading(submitBtn, true, defaultBtnHtml);

    const result = await ClassHubAuth.recoverPassword(email);

    UIUtils.setLoading(submitBtn, false, defaultBtnHtml);

    if (result.success) {
      resetForm.classList.remove('d-none');
      tokenInput.value = '';
      tokenInput.focus();
      UIUtils.showAlert(
        alertBoxId,
        `${result.message} Informe o token temporário (válido por 15 minutos) e defina sua nova senha.`,
        'success'
      );
    } else {
      UIUtils.showAlert(
        alertBoxId,
        result.error || 'Erro ao processar o pedido. Verifique o e-mail informado.',
        'danger'
      );
    }
  });

  resetForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    UIUtils.hideAlert(alertBoxId);

    const email = emailInput.value.trim();
    const token = tokenInput.value.trim();
    const newPassword = newPasswordInput.value;
    const confirmNewPassword = confirmNewPasswordInput.value;

    let hasError = false;

    if (!token) {
      UIUtils.setFieldError(tokenInput, document.getElementById('token-feedback'), 'Informe o token de recuperação');
      hasError = true;
    } else {
      UIUtils.setFieldError(tokenInput, document.getElementById('token-feedback'), '');
    }

    if (!newPassword || newPassword.length < 8) {
      UIUtils.setFieldError(newPasswordInput, document.getElementById('new-password-feedback'), 'Mínimo de 8 caracteres');
      hasError = true;
    } else {
      UIUtils.setFieldError(newPasswordInput, document.getElementById('new-password-feedback'), '');
    }

    if (newPassword !== confirmNewPassword) {
      UIUtils.setFieldError(confirmNewPasswordInput, document.getElementById('confirm-new-password-feedback'), 'As senhas não coincidem');
      hasError = true;
    } else {
      UIUtils.setFieldError(confirmNewPasswordInput, document.getElementById('confirm-new-password-feedback'), '');
    }

    if (hasError) {
      UIUtils.showAlert(alertBoxId, 'Corrija os campos sinalizados para redefinir a senha.', 'danger');
      return;
    }

    const defaultResetHtml = '<i class="bi bi-check-lg me-2"></i> Redefinir Senha';
    UIUtils.setLoading(resetSubmitBtn, true, defaultResetHtml);

    const result = await ClassHubAuth.resetPassword(email, token, newPassword);

    UIUtils.setLoading(resetSubmitBtn, false, defaultResetHtml);

    if (result.success) {
      UIUtils.showAlert(alertBoxId, 'Senha redefinida com sucesso! Redirecionando para o login...', 'success');
      setTimeout(() => {
        window.location.href = 'login.html';
      }, 1500);
    } else {
      UIUtils.showAlert(alertBoxId, result.error || 'Token inválido, expirado ou já utilizado.', 'danger');
    }
  });
});