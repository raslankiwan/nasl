import { useState } from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ApiError, request } from '../api/client';
import { pullFlock } from '../sync/device';
import { spacing, createThemedStyles } from '../theme';
import { Body, Button, Notice } from './ui';

/**
 * Remove an animal the owner added by mistake.
 *
 * Online only, unlike every capture screen: the server refuses an animal that already has records,
 * and an owner who taps delete in the pen must learn that now, not days later from a stuck outbox.
 * The confirmation is inline rather than a native alert, which the web build cannot show.
 */
export function DeleteAnimalEntry({
  farmId,
  animalId,
  label,
}: {
  farmId: string;
  animalId: string;
  label: string;
}) {
  const styles = useStyles();
  const router = useRouter();
  const { t, i18n } = useTranslation(['animals', 'common']);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [records, setRecords] = useState<string[]>([]);

  const remove = async () => {
    setBusy(true);
    setError(null);
    setRecords([]);
    try {
      await request(`/v1/farms/${farmId}/animals/${animalId}`, { method: 'DELETE' });
    } catch (err) {
      setConfirming(false);
      setBusy(false);
      if (!(err instanceof ApiError)) {
        setError(t('animals:deleteEntryOffline'));
      } else if (err.code === 'conflict') {
        const found = (err.details as { records?: unknown } | undefined)?.records;
        setError(t('animals:deleteEntryRefused'));
        setRecords(Array.isArray(found) ? found.filter((r) => typeof r === 'string') : []);
      } else {
        setError(err.message || t('common:errorRetry'));
      }
      return;
    }
    // The server marked it deleted; the pull is what takes it off this phone's flock list.
    await pullFlock(farmId, true).catch(() => undefined);
    setBusy(false);
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)/flock');
  };

  return (
    <View style={styles.root}>
      <Body muted>{t('animals:deleteEntryHint')}</Body>
      {error ? (
        <View style={styles.gap}>
          <Notice tone="danger">
            {error}
            {records.length > 0
              ? `\n${t('animals:deleteEntryRecords', {
                  records: records
                    .map((kind) =>
                      t(
                        `animals:deleteRecordKinds.${kind}` as 'animals:deleteRecordKinds.weights',
                        {
                          defaultValue: kind,
                        },
                      ),
                    )
                    .join(i18n.resolvedLanguage === 'ar' ? '، ' : ', '),
                })}`
              : ''}
          </Notice>
        </View>
      ) : null}
      <View style={styles.gap}>
        {confirming ? (
          <>
            <Notice tone="danger">{t('animals:deleteEntryConfirm', { label })}</Notice>
            <View style={styles.gap}>
              <Button
                label={t('animals:deleteEntryYes')}
                onPress={() => void remove()}
                busy={busy}
              />
            </View>
            <Button
              label={t('common:cancel')}
              variant="text"
              onPress={() => setConfirming(false)}
              disabled={busy}
            />
          </>
        ) : (
          <Button
            label={t('animals:deleteEntry')}
            variant="secondary"
            onPress={() => setConfirming(true)}
          />
        )}
      </View>
    </View>
  );
}

const useStyles = createThemedStyles(() => ({
  root: { marginTop: spacing.lg },
  gap: { marginTop: spacing.sm },
}));
