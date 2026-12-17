import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '@nasl/shared';
import { apiClient, ApiError } from '../api/client';
import { PasswordInput } from './PasswordInput';

export function ResetUserPassword({ userId }: { userId: string }) {
  const { t } = useTranslation(['admin', 'auth', 'common']);
  const [password, setPassword] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  return (
    <form
      className="card section"
      onSubmit={(event) => {
        event.preventDefault();
        if (busy) return;
        setBusy(true);
        setError(null);
        setSaved(false);
        void apiClient
          .post(`/v1/admin/users/${userId}/password`, { password, reason })
          .then(() => {
            setSaved(true);
            setPassword('');
            setReason('');
          })
          .catch((error: unknown) =>
            setError(error instanceof ApiError ? error.message : t('common:errorRetry')),
          )
          .finally(() => setBusy(false));
      }}
    >
      <h2>{t('admin:resetPassword')}</h2>
      <p>{t('admin:resetPasswordHint')}</p>
      <div className="field">
        <label htmlFor="reset-password">{t('auth:newPassword')}</label>
        <PasswordInput
          id="reset-password"
          dir="ltr"
          autoComplete="new-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          minLength={PASSWORD_MIN_LENGTH}
          maxLength={PASSWORD_MAX_LENGTH}
          aria-describedby="reset-password-hint"
          required
        />
        <span id="reset-password-hint" className="hint">
          {t('auth:passwordHint')}
        </span>
      </div>
      <div className="field">
        <label htmlFor="reset-reason">{t('admin:resetReason')}</label>
        <input
          id="reset-reason"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          minLength={3}
          maxLength={300}
          required
        />
      </div>
      {error ? (
        <p className="notice danger" role="alert">
          {error}
        </p>
      ) : null}
      {saved ? (
        <p className="notice" role="status">
          {t('admin:passwordResetSaved')}
        </p>
      ) : null}
      <button
        className="primary"
        disabled={busy || password.length < PASSWORD_MIN_LENGTH || reason.trim().length < 3}
      >
        {t('admin:setNewPassword')}
      </button>
    </form>
  );
}
