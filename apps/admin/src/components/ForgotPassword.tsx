import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '@nasl/shared';
import { apiClient, ApiError } from '../api/client';
import { PasswordInput } from './PasswordInput';

/** Request an emailed code, then choose a new password with it. Every session ends on success. */
export function ForgotPassword({
  initialEmail,
  onDone,
  onBack,
}: {
  initialEmail: string;
  onDone: () => void;
  onBack: () => void;
}) {
  const { t } = useTranslation(['auth', 'common']);
  const [email, setEmail] = useState(initialEmail);
  const [resetId, setResetId] = useState<string>();
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!cooldown) return;
    const timer = setTimeout(() => setCooldown((value) => value - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? t(`auth:errors.${err.code}`, { defaultValue: t('common:errorRetry') })
          : t('common:errorRetry'),
      );
    } finally {
      setBusy(false);
    }
  };
  const requestCode = () =>
    run(async () => {
      const result = await apiClient.post<{ resetId: string }>('/v1/auth/password/forgot', {
        email: email.trim(),
      });
      setResetId(result.resetId);
      setCode('');
      setCooldown(60);
    });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!resetId) {
      void requestCode();
      return;
    }
    if (password !== confirmation) {
      setError(t('auth:passwordMismatch'));
      return;
    }
    void run(async () => {
      await apiClient.post('/v1/auth/password/reset', { resetId, code, password });
      onDone();
    });
  };

  return (
    <>
      {error ? (
        <div className="notice danger" role="alert">
          {error}
        </div>
      ) : null}
      <p className="sub">{t(resetId ? 'auth:resetCodeHint' : 'auth:resetHint', { email })}</p>
      <form onSubmit={submit}>
        <fieldset disabled={busy}>
          <div className="field">
            <label htmlFor="reset-email">{t('auth:email')}</label>
            <input
              id="reset-email"
              type="email"
              dir="ltr"
              autoComplete="email"
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                setResetId(undefined);
                setCode('');
              }}
              maxLength={254}
              required
            />
          </div>
          {resetId ? (
            <>
              <div className="field">
                <label htmlFor="reset-code">{t('auth:resetCode')}</label>
                <input
                  id="reset-code"
                  dir="ltr"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="\d{6}"
                  value={code}
                  onChange={(event) =>
                    setCode(
                      event.target.value.replace(/[٠-٩۰-۹]/g, (digit) =>
                        String(digit.charCodeAt(0) - (digit <= '٩' ? 1632 : 1776)),
                      ),
                    )
                  }
                  maxLength={6}
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="reset-new-password">{t('auth:newPassword')}</label>
                <PasswordInput
                  id="reset-new-password"
                  dir="ltr"
                  autoComplete="new-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  minLength={PASSWORD_MIN_LENGTH}
                  maxLength={PASSWORD_MAX_LENGTH}
                  aria-describedby="reset-new-password-hint"
                  required
                />
                <span id="reset-new-password-hint" className="hint">
                  {t('auth:passwordHint')}
                </span>
              </div>
              <div className="field">
                <label htmlFor="reset-confirmation">{t('auth:confirmPassword')}</label>
                <PasswordInput
                  id="reset-confirmation"
                  dir="ltr"
                  autoComplete="new-password"
                  value={confirmation}
                  onChange={(event) => setConfirmation(event.target.value)}
                  maxLength={PASSWORD_MAX_LENGTH}
                  required
                />
              </div>
              <button className="primary" type="submit">
                {t(busy ? 'common:loading' : 'auth:saveNewPassword')}
              </button>
            </>
          ) : (
            <button className="primary" type="submit">
              {t(busy ? 'common:loading' : 'auth:sendResetCode')}
            </button>
          )}
        </fieldset>
      </form>
      {resetId ? (
        <button type="button" disabled={busy || cooldown > 0} onClick={() => void requestCode()}>
          {cooldown ? t('auth:verificationCooldown', { seconds: cooldown }) : t('auth:resendCode')}
        </button>
      ) : null}
      <button type="button" disabled={busy} onClick={onBack}>
        {t('auth:backToSignIn')}
      </button>
    </>
  );
}
