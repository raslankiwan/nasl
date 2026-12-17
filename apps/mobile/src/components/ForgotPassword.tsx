import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '@nasl/shared';
import { api, ApiError } from '../api/client';
import { Body, Button, Field, Notice } from './ui';
import { spacing } from '../theme';

/** Arabic-Indic and Persian digits typed on an Arabic keyboard become the ASCII the API expects. */
const asciiDigits = (value: string) =>
  value.replace(/[٠-٩۰-۹]/g, (digit) => String(digit.charCodeAt(0) - (digit <= '٩' ? 1632 : 1776)));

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

  const fail = (err: unknown) =>
    setError(
      err instanceof ApiError
        ? t(`auth:errors.${err.code}`, { defaultValue: t('common:errorRetry') })
        : t('common:errorRetry'),
    );

  const requestCode = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api.post<{ resetId: string }>('/v1/auth/password/forgot', {
        email: email.trim(),
      });
      setResetId(result.resetId);
      setCode('');
      setCooldown(60);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (busy || !resetId) return;
    setError(null);
    if (password !== confirmation) {
      setError(t('auth:passwordMismatch'));
      return;
    }
    setBusy(true);
    try {
      await api.post('/v1/auth/password/reset', { resetId, code, password });
      onDone();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <View style={styles.intro}>
        <Body muted>{t(resetId ? 'auth:resetCodeHint' : 'auth:resetHint', { email })}</Body>
      </View>
      <Field
        label={t('auth:email')}
        value={email}
        onChangeText={(value) => {
          setEmail(value);
          setResetId(undefined);
          setCode('');
        }}
        keyboardType="email-address"
        autoComplete="email"
        autoCapitalize="none"
        autoCorrect={false}
        editable={!busy}
        maxLength={254}
        style={styles.latin}
      />
      {resetId ? (
        <>
          <Field
            label={t('auth:resetCode')}
            value={code}
            onChangeText={(value) => setCode(asciiDigits(value))}
            keyboardType="number-pad"
            autoComplete="one-time-code"
            maxLength={6}
            editable={!busy}
            style={styles.latin}
          />
          <Field
            label={t('auth:newPassword')}
            hint={t('auth:passwordHint')}
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoComplete="new-password"
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={PASSWORD_MAX_LENGTH}
            editable={!busy}
            style={styles.latin}
          />
          <Field
            label={t('auth:confirmPassword')}
            value={confirmation}
            onChangeText={setConfirmation}
            secureTextEntry
            autoComplete="new-password"
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={PASSWORD_MAX_LENGTH}
            editable={!busy}
            style={styles.latin}
            onSubmitEditing={() => void save()}
          />
          <Button
            label={t('auth:saveNewPassword')}
            busy={busy}
            disabled={
              !/^\d{6}$/.test(code) || password.length < PASSWORD_MIN_LENGTH || !confirmation
            }
            onPress={() => void save()}
          />
        </>
      ) : null}
      <Button
        variant={resetId ? 'text' : 'primary'}
        label={
          cooldown
            ? t('auth:verificationCooldown', { seconds: cooldown })
            : t(resetId ? 'auth:resendCode' : 'auth:sendResetCode')
        }
        busy={!resetId && busy}
        disabled={busy || cooldown > 0 || !email.includes('@')}
        onPress={() => void requestCode()}
      />
      <Button variant="text" label={t('auth:backToSignIn')} disabled={busy} onPress={onBack} />
    </>
  );
}

const styles = StyleSheet.create({
  intro: { marginBottom: spacing.md },
  latin: { textAlign: 'left', writingDirection: 'ltr' },
});
