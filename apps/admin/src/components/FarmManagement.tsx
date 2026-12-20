import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ROLES, SPECIES } from '@nasl/shared';
import { apiClient, ApiError } from '../api/client';
import { UserLink } from './UserLink';

export interface ManagedFarm {
  id: string;
  name: string;
  ownerUserId: string;
  country: string;
  currency: string;
  timezone: string;
  species: string[];
  calendarPreference: string;
  deletedAt: string | null;
  members: Array<{
    userId: string;
    name: string | null;
    email: string | null;
    username: string | null;
    role: string;
    status: string;
    expiresAt: string | null;
  }>;
}

const MEMBER_ROLES = ROLES.filter((role) => role !== 'owner');

function useFarmAction(farmId: string, onDone: (message: string) => void) {
  const queryClient = useQueryClient();
  const { t } = useTranslation(['common']);
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: ({ run }: { run: () => Promise<unknown>; message: string }) => run(),
    onSuccess: async (_data, { message }) => {
      setError(null);
      onDone(message);
      await queryClient.invalidateQueries({ queryKey: ['admin', 'farm', farmId] });
      await queryClient.invalidateQueries({ queryKey: ['admin', 'farms'] });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : t('common:errorRetry')),
  });
  return { mutation, error };
}

function ReasonField({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation(['admin']);
  return (
    <div className="field">
      <label htmlFor={id}>{t('admin:changeReason')}</label>
      <input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        minLength={3}
        maxLength={300}
        required
      />
      <span className="hint">{t('admin:reasonHint')}</span>
    </div>
  );
}

/** Farm settings: the same fields the farm was created with. */
export function FarmSettingsForm({ farm }: { farm: ManagedFarm }) {
  const { t } = useTranslation(['admin', 'common', 'animals']);
  const [saved, setSaved] = useState(false);
  const { mutation, error } = useFarmAction(farm.id, () => setSaved(true));
  const [form, setForm] = useState({
    name: farm.name,
    country: farm.country,
    currency: farm.currency,
    timezone: farm.timezone,
    species: farm.species,
    calendarPreference: farm.calendarPreference,
  });
  const [reason, setReason] = useState('');
  const set = (key: keyof typeof form, value: unknown) => {
    setSaved(false);
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const changes = Object.fromEntries(
      Object.entries(form).filter(
        ([key, value]) => JSON.stringify(value) !== JSON.stringify(farm[key as keyof typeof form]),
      ),
    );
    mutation.mutate({
      run: () => apiClient.patch(`/v1/admin/farms/${farm.id}`, { ...changes, reason }),
      message: 'saved',
    });
  };

  return (
    <form className="card" style={{ marginBlockEnd: 20 }} onSubmit={submit}>
      <h2 style={{ marginBlockStart: 0, fontSize: '1rem' }}>{t('admin:farmSettings')}</h2>
      {error ? <div className="notice danger">{error}</div> : null}
      {saved ? (
        <div className="notice" role="status">
          {t('admin:settingsSaved')}
        </div>
      ) : null}
      <div className="form-grid">
        <div className="field">
          <label htmlFor="farm-name">{t('admin:fields.name')}</label>
          <input
            id="farm-name"
            value={form.name}
            onChange={(e) => set('name', e.target.value)}
            maxLength={120}
            required
          />
        </div>
        <div className="field">
          <label htmlFor="farm-country">{t('admin:fields.country')}</label>
          <input
            id="farm-country"
            dir="ltr"
            value={form.country}
            onChange={(e) => set('country', e.target.value.toUpperCase())}
            minLength={2}
            maxLength={2}
            required
          />
        </div>
        <div className="field">
          <label htmlFor="farm-currency">{t('admin:fields.currency')}</label>
          <input
            id="farm-currency"
            dir="ltr"
            value={form.currency}
            onChange={(e) => set('currency', e.target.value.toUpperCase())}
            minLength={3}
            maxLength={3}
            required
          />
        </div>
        <div className="field">
          <label htmlFor="farm-timezone">{t('admin:fields.timezone')}</label>
          <input
            id="farm-timezone"
            dir="ltr"
            value={form.timezone}
            onChange={(e) => set('timezone', e.target.value)}
            required
          />
        </div>
        <div className="field">
          <label htmlFor="farm-calendar">{t('admin:fields.calendar')}</label>
          <select
            id="farm-calendar"
            value={form.calendarPreference}
            onChange={(e) => set('calendarPreference', e.target.value)}
          >
            <option value="gregorian">{t('admin:calendars.gregorian')}</option>
            <option value="hijri">{t('admin:calendars.hijri')}</option>
          </select>
        </div>
        <fieldset>
          <legend>{t('admin:fields.species')}</legend>
          {SPECIES.map((species) => (
            <label key={species} style={{ marginInlineEnd: 12 }}>
              <input
                type="checkbox"
                checked={form.species.includes(species)}
                onChange={(e) =>
                  set(
                    'species',
                    e.target.checked
                      ? [...form.species, species]
                      : form.species.filter((s) => s !== species),
                  )
                }
              />{' '}
              {t(`animals:speciesValues.${species}`)}
            </label>
          ))}
        </fieldset>
        <ReasonField id="farm-reason" value={reason} onChange={setReason} />
      </div>
      <button
        className="primary"
        type="submit"
        disabled={mutation.isPending || reason.trim().length < 3 || form.species.length === 0}
      >
        {t('common:save')}
      </button>
    </form>
  );
}

/** Members other than the owner: add, change role or end date, remove or give access back. */
export function FarmMembers({ farm }: { farm: ManagedFarm }) {
  const { t } = useTranslation(['admin', 'common', 'roles']);
  const [message, setMessage] = useState<string | null>(null);
  const { mutation, error } = useFarmAction(farm.id, setMessage);
  const [identifier, setIdentifier] = useState('');
  const [role, setRole] = useState<string>('worker');
  const [expiresAt, setExpiresAt] = useState('');
  const [reason, setReason] = useState('');
  const deleted = Boolean(farm.deletedAt);

  const add = (event: FormEvent) => {
    event.preventDefault();
    mutation.mutate({
      run: async () => {
        await apiClient.post(`/v1/admin/farms/${farm.id}/members`, {
          identifier,
          role,
          expiresAt: expiresAt || null,
          reason,
        });
        setIdentifier('');
        setExpiresAt('');
      },
      message: t('admin:memberAdded'),
    });
  };

  const update = (userId: string, change: Record<string, unknown>) =>
    mutation.mutate({
      run: () =>
        apiClient.patch(`/v1/admin/farms/${farm.id}/members/${userId}`, { ...change, reason }),
      message: t('admin:memberSaved'),
    });

  const reasonReady = reason.trim().length >= 3;

  return (
    <section className="card" style={{ marginBlockEnd: 20 }}>
      <h2 style={{ marginBlockStart: 0, fontSize: '1rem' }}>{t('admin:members')}</h2>
      {error ? <div className="notice danger">{error}</div> : null}
      {message ? (
        <div className="notice" role="status">
          {message}
        </div>
      ) : null}
      <ReasonField id="member-reason" value={reason} onChange={setReason} />
      <div className="table-wrap">
        <table className="responsive-table">
          <thead>
            <tr>
              <th>{t('admin:members')}</th>
              <th>{t('admin:role')}</th>
              <th>{t('admin:memberStatus')}</th>
              <th>{t('admin:inviteAction')}</th>
            </tr>
          </thead>
          <tbody>
            {farm.members.map((m) => {
              const isOwner = m.userId === farm.ownerUserId;
              return (
                <tr key={m.userId}>
                  <td data-label={t('admin:members')}>
                    <UserLink
                      user={{ id: m.userId, name: m.name, email: m.email, username: m.username }}
                    />
                  </td>
                  <td data-label={t('admin:role')}>
                    {isOwner || deleted ? (
                      t(`roles:${m.role}` as 'roles:owner')
                    ) : (
                      <select
                        aria-label={t('admin:role')}
                        value={m.role}
                        disabled={!reasonReady || mutation.isPending}
                        onChange={(e) => update(m.userId, { role: e.target.value })}
                      >
                        {MEMBER_ROLES.map((r) => (
                          <option key={r} value={r}>
                            {t(`roles:${r}` as 'roles:owner')}
                          </option>
                        ))}
                      </select>
                    )}
                  </td>
                  <td data-label={t('admin:memberStatus')}>
                    <span className={`pill${m.status === 'active' ? ' good' : ''}`}>
                      {t(
                        `admin:membershipStates.${m.expiresAt && new Date(m.expiresAt).getTime() < Date.now() && m.status === 'active' ? 'expired' : m.status}` as 'admin:membershipStates.active',
                      )}
                    </span>
                  </td>
                  <td data-label={t('admin:inviteAction')}>
                    {isOwner ? (
                      <span className="hint">{t('admin:ownerMembershipHint')}</span>
                    ) : deleted ? null : (
                      <button
                        type="button"
                        disabled={!reasonReady || mutation.isPending}
                        onClick={() =>
                          update(m.userId, {
                            status: m.status === 'active' ? 'revoked' : 'active',
                          })
                        }
                      >
                        {m.status === 'active' ? t('admin:revokeAccess') : t('admin:restoreAccess')}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {deleted ? null : (
        <form onSubmit={add} style={{ marginBlockStart: 16 }}>
          <h3 style={{ fontSize: '0.95rem' }}>{t('admin:addMember')}</h3>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="member-account">{t('admin:memberAccount')}</label>
              <input
                id="member-account"
                dir="ltr"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                minLength={3}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="member-role">{t('admin:role')}</label>
              <select id="member-role" value={role} onChange={(e) => setRole(e.target.value)}>
                {MEMBER_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {t(`roles:${r}` as 'roles:owner')}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="member-expires">{t('admin:memberExpires')}</label>
              <input
                id="member-expires"
                type="date"
                value={expiresAt}
                onChange={(e) => setExpiresAt(e.target.value)}
              />
            </div>
          </div>
          <button className="primary" type="submit" disabled={!reasonReady || mutation.isPending}>
            {t('admin:addMember')}
          </button>
        </form>
      )}
    </section>
  );
}

/** Delete the farm (typing its name to confirm), or restore a deleted one. */
export function FarmDeletion({ farm }: { farm: ManagedFarm }) {
  const { t } = useTranslation(['admin', 'common']);
  const { mutation, error } = useFarmAction(farm.id, () => setConfirmName(''));
  const [confirmName, setConfirmName] = useState('');
  const [reason, setReason] = useState('');
  const deleted = Boolean(farm.deletedAt);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    mutation.mutate({
      run: () =>
        deleted
          ? apiClient.post(`/v1/admin/farms/${farm.id}/restore`, { reason })
          : apiClient.post(`/v1/admin/farms/${farm.id}/delete`, { reason, confirmName }),
      message: '',
    });
  };

  return (
    <form className="card" style={{ marginBlockEnd: 20 }} onSubmit={submit}>
      <h2 style={{ marginBlockStart: 0, fontSize: '1rem' }}>
        {deleted ? t('admin:restoreFarm') : t('admin:deleteFarm')}
      </h2>
      {error ? <div className="notice danger">{error}</div> : null}
      <p className="hint">{deleted ? t('admin:farmDeletedNotice') : t('admin:deleteFarmHint')}</p>
      <div className="form-grid">
        {deleted ? null : (
          <div className="field">
            <label htmlFor="confirm-farm-name">{t('admin:confirmFarmName')}</label>
            <input
              id="confirm-farm-name"
              value={confirmName}
              onChange={(e) => setConfirmName(e.target.value)}
              required
            />
          </div>
        )}
        <ReasonField id="deletion-reason" value={reason} onChange={setReason} />
      </div>
      <button
        className="primary"
        type="submit"
        disabled={
          mutation.isPending ||
          reason.trim().length < 3 ||
          (!deleted && confirmName.trim() !== farm.name)
        }
      >
        {deleted ? t('admin:restoreFarm') : t('admin:deleteFarm')}
      </button>
    </form>
  );
}
