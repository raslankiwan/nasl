import { useState, type FormEvent } from 'react';
import { Link, useParams } from '@tanstack/react-router';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { formatDate, formatNumber, type Locale } from '@nasl/i18n';
import { apiClient, ApiError, farmWrite } from '../api/client';
import { PageHead } from '../components/Layout';
import { PAGE_SIZE, Pagination } from '../components/Pagination';
import {
  RECORD_TYPES,
  type CreateSpec,
  type FieldDef,
  type RecordType,
} from '../farmRecords/recordTypes';
import { RecordForm, toApiValue, valuesFrom, type FormValues } from '../farmRecords/RecordForm';
import { useLookups, type Lookups } from '../farmRecords/lookups';

type StoredRecord = Record<string, unknown> & { id: string; deletedAt?: string | null };
interface RecordsBody {
  records: StoredRecord[];
  total: number;
}

type Panel =
  | { kind: 'create'; spec: CreateSpec }
  | { kind: 'edit'; record: StoredRecord }
  | { kind: 'delete'; record: StoredRecord }
  | { kind: 'restore'; record: StoredRecord }
  | null;

/** The administrator's view of one farm's records, with add, correct, delete and restore. */
export function FarmRecords() {
  const { farmId } = useParams({ from: '/farms/$farmId/records' });
  const { t, i18n } = useTranslation(['admin', 'common']);
  const tx = t as unknown as (key: string, options?: Record<string, unknown>) => string;
  const locale = (i18n.resolvedLanguage ?? 'ar') as Locale;
  const queryClient = useQueryClient();
  const lookups = useLookups(farmId);

  const [typeName, setTypeName] = useState(RECORD_TYPES[0]!.name);
  const [deleted, setDeleted] = useState(false);
  const [skip, setSkip] = useState(0);
  const [panel, setPanel] = useState<Panel>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const type = RECORD_TYPES.find((r) => r.name === typeName)!;

  const records = useQuery({
    queryKey: ['admin', 'farm', farmId, 'records', typeName, deleted, skip],
    queryFn: () =>
      apiClient.get<RecordsBody>(
        `/v1/admin/farms/${farmId}/records/${typeName}?deleted=${deleted ? 'only' : 'exclude'}&limit=${PAGE_SIZE}&skip=${skip}`,
      ),
    placeholderData: keepPreviousData,
  });

  const done = async (message: string) => {
    setPanel(null);
    setError(null);
    setNotice(message);
    await queryClient.invalidateQueries({ queryKey: ['admin', 'farm', farmId] });
  };
  const failed = (err: unknown) => {
    if (err instanceof ApiError) {
      const reason = (err.details as { reason?: string } | undefined)?.reason;
      if (reason === 'activeWithdrawal') return setError(tx('admin:activeWithdrawal'));
      if (reason === 'hasRecords') return setError(tx('admin:animalHasRecords'));
      return setError(err.message);
    }
    setError(tx('common:errorRetry'));
  };

  const save = useMutation({
    mutationFn: async ({ values, reason }: { values: FormValues; reason: string }) => {
      if (panel?.kind === 'create') return create(farmId, panel.spec, values, reason);
      if (panel?.kind === 'edit') return edit(farmId, type, panel.record, values, reason);
    },
    onSuccess: () => done(tx('admin:recordSaved')),
    onError: failed,
  });

  const remove = useMutation({
    mutationFn: ({ record, reason }: { record: StoredRecord; reason: string }) =>
      type.farmRoute
        ? farmWrite('DELETE', `/v1/farms/${farmId}/${type.farmRoute}/${record.id}`, reason)
        : apiClient.post(`/v1/admin/farms/${farmId}/records/${type.name}/${record.id}/delete`, {
            reason,
          }),
    onSuccess: () => done(tx('admin:recordDeleted')),
    onError: failed,
  });

  const restore = useMutation({
    mutationFn: ({ record, reason }: { record: StoredRecord; reason: string }) =>
      apiClient.post(`/v1/admin/farms/${farmId}/records/${type.name}/${record.id}/restore`, {
        reason,
      }),
    onSuccess: () => done(tx('admin:recordRestored')),
    onError: failed,
  });

  const open = (next: Panel) => {
    setPanel(next);
    setError(null);
    setNotice(null);
  };

  return (
    <>
      <Link to="/farms/$farmId" params={{ farmId }}>
        {tx('admin:farms')}
      </Link>
      <PageHead title={tx('admin:farmRecords')}>
        {type.create.map((spec) => (
          <button
            key={spec.kind}
            type="button"
            className="primary"
            onClick={() => open({ kind: 'create', spec })}
          >
            {tx(`admin:createKinds.${spec.kind}`)}
          </button>
        ))}
      </PageHead>

      <div className="notice">{tx('admin:recordsSafety')}</div>

      <div className="form-grid" style={{ marginBlockEnd: 16 }}>
        <div className="field">
          <label htmlFor="record-type">{tx('admin:recordType')}</label>
          <select
            id="record-type"
            value={typeName}
            onChange={(e) => {
              setTypeName(e.target.value);
              setSkip(0);
              open(null);
            }}
          >
            {RECORD_TYPES.map((r) => (
              <option key={r.name} value={r.name}>
                {tx(`admin:recordTypes.${r.name}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>
            <input
              type="checkbox"
              checked={deleted}
              onChange={(e) => {
                setDeleted(e.target.checked);
                setSkip(0);
                open(null);
              }}
            />{' '}
            {tx('admin:showDeleted')}
          </label>
        </div>
      </div>

      {notice ? (
        <div className="notice" role="status">
          {notice}
        </div>
      ) : null}

      {panel?.kind === 'create' || panel?.kind === 'edit' ? (
        <RecordForm
          key={panel.kind === 'create' ? panel.spec.kind : panel.record.id}
          title={
            panel.kind === 'create'
              ? tx(`admin:createKinds.${panel.spec.kind}`)
              : tx('admin:editRecord')
          }
          fields={panel.kind === 'create' ? panel.spec.fields : type.edit}
          initial={
            panel.kind === 'create'
              ? defaults(panel.spec.fields)
              : valuesFrom(panel.record, type.edit)
          }
          lookups={lookups}
          submitLabel={tx('common:save')}
          pending={save.isPending}
          error={error}
          onSubmit={(values, reason) => save.mutate({ values, reason })}
          onCancel={() => open(null)}
        />
      ) : null}

      {panel?.kind === 'delete' || panel?.kind === 'restore' ? (
        <ReasonForm
          title={tx(
            panel.kind === 'delete' ? 'admin:deleteRecordTitle' : 'admin:restoreRecordTitle',
          )}
          submitLabel={tx(panel.kind === 'delete' ? 'common:delete' : 'admin:restoreRecord')}
          pending={remove.isPending || restore.isPending}
          error={error}
          onCancel={() => open(null)}
          onSubmit={(reason) =>
            panel.kind === 'delete'
              ? remove.mutate({ record: panel.record, reason })
              : restore.mutate({ record: panel.record, reason })
          }
        />
      ) : null}

      {records.isLoading ? (
        <div className="loading">{tx('common:loading')}</div>
      ) : records.isError || !records.data ? (
        <div className="notice danger" role="alert">
          {tx('common:errorRetry')}
        </div>
      ) : records.data.records.length === 0 ? (
        <div className="empty">{tx('admin:noRecords')}</div>
      ) : (
        <div className="table-wrap">
          <table className="responsive-table">
            <thead>
              <tr>
                {type.columns.map((c) => (
                  <th key={c.name}>{tx(`admin:fields.${c.label ?? c.name}`)}</th>
                ))}
                <th>{tx('admin:inviteAction')}</th>
              </tr>
            </thead>
            <tbody>
              {records.data.records.map((record) => (
                <tr key={record.id}>
                  {type.columns.map((c) => (
                    <td key={c.name} data-label={tx(`admin:fields.${c.label ?? c.name}`)}>
                      <Cell field={c} value={record[c.name]} lookups={lookups} locale={locale} />
                    </td>
                  ))}
                  <td data-label={tx('admin:inviteAction')}>
                    <div className="page-actions">
                      {deleted ? (
                        <button type="button" onClick={() => open({ kind: 'restore', record })}>
                          {tx('admin:restoreRecord')}
                        </button>
                      ) : (
                        <>
                          <button type="button" onClick={() => open({ kind: 'edit', record })}>
                            {tx('common:edit')}
                          </button>
                          <button type="button" onClick={() => open({ kind: 'delete', record })}>
                            {tx('common:delete')}
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {records.data ? (
        <Pagination skip={skip} total={records.data.total} onChange={setSkip} />
      ) : null}
    </>
  );
}

function defaults(fields: FieldDef[]): FormValues {
  const today = new Date().toISOString().slice(0, 10);
  return Object.fromEntries(
    fields.map((field) => [
      field.name,
      field.kind === 'date' && field.required
        ? today
        : field.kind === 'checkbox'
          ? field.name === 'paid'
          : field.kind === 'animals' || field.kind === 'offspring'
            ? []
            : field.options && field.required
              ? field.options[0]
              : '',
    ]),
  );
}

/** Create through the farm's own validated route. Empty optional fields are left out. */
function create(farmId: string, spec: CreateSpec, values: FormValues, reason: string) {
  const body: Record<string, unknown> = {};
  for (const field of spec.fields) {
    const value = toApiValue(field, values[field.name]);
    if (value !== null) body[field.name] = value;
  }
  return farmWrite(
    'POST',
    `/v1/farms/${farmId}/${spec.path}`,
    reason,
    spec.toBody ? spec.toBody(body) : body,
  );
}

/** Send only what changed. Animals and pens use their farm routes, everything else the console's. */
async function edit(
  farmId: string,
  type: RecordType,
  record: StoredRecord,
  values: FormValues,
  reason: string,
) {
  const before = valuesFrom(record, type.edit);
  const changes: Record<string, unknown> = {};
  for (const field of type.edit) {
    if (JSON.stringify(values[field.name]) === JSON.stringify(before[field.name])) continue;
    changes[field.name] = toApiValue(field, values[field.name]);
  }
  if (Object.keys(changes).length === 0) return;
  if (!type.farmRoute)
    return apiClient.patch(`/v1/admin/farms/${farmId}/records/${type.name}/${record.id}`, {
      reason,
      changes,
    });

  const path = `/v1/farms/${farmId}/${type.farmRoute}/${record.id}`;
  const { status, ...patch } = changes;
  // Farm routes take a missing field as "unchanged"; only a name can be cleared.
  const sendable = Object.fromEntries(
    Object.entries(patch).filter(([key, value]) => value !== null || key === 'name'),
  );
  if (Object.keys(sendable).length > 0) await farmWrite('PATCH', path, reason, sendable);
  // A status change goes through its own route, which keeps the withdrawal gate on a sale.
  if (status) await farmWrite('POST', `${path}/status`, reason, { status });
}

function Cell({
  field,
  value,
  lookups,
  locale,
}: {
  field: FieldDef;
  value: unknown;
  lookups: Lookups;
  locale: Locale;
}) {
  const { t } = useTranslation(['admin', 'common']);
  const tx = t as unknown as (key: string) => string;
  if (value === null || value === undefined || value === '') return <>—</>;
  switch (field.kind) {
    case 'date':
      return <>{formatDate(new Date(String(value)), locale)}</>;
    case 'checkbox':
      return <>{tx(value ? 'common:yes' : 'common:no')}</>;
    case 'number':
      return <>{formatNumber(Number(value), locale)}</>;
    case 'select':
      return <>{field.labels ? tx(`${field.labels}.${String(value)}`) : String(value)}</>;
    case 'animal':
      return <bdi>{lookups.animalLabel(String(value))}</bdi>;
    case 'animals':
      return <bdi>{(value as string[]).map(lookups.animalLabel).join('، ')}</bdi>;
    case 'group':
      return <>{lookups.groupName(String(value))}</>;
    default:
      // Farm numbers such as M12 are identifiers: shown as typed, in their own bidi run.
      return <bdi>{String(value)}</bdi>;
  }
}

function ReasonForm({
  title,
  submitLabel,
  pending,
  error,
  onSubmit,
  onCancel,
}: {
  title: string;
  submitLabel: string;
  pending: boolean;
  error: string | null;
  onSubmit: (reason: string) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation(['admin', 'common']);
  const [reason, setReason] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit(reason);
  };
  return (
    <form className="card" style={{ marginBlockEnd: 20 }} onSubmit={submit}>
      <h2 style={{ marginBlockStart: 0, fontSize: '1rem' }}>{title}</h2>
      {error ? (
        <div className="notice danger" role="alert">
          {error}
        </div>
      ) : null}
      <div className="field">
        <label htmlFor="action-reason">{t('admin:changeReason')}</label>
        <input
          id="action-reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          minLength={3}
          maxLength={300}
          required
        />
        <span className="hint">{t('admin:reasonHint')}</span>
      </div>
      <div className="page-actions">
        <button className="primary" type="submit" disabled={pending || reason.trim().length < 3}>
          {submitLabel}
        </button>
        <button type="button" onClick={onCancel}>
          {t('common:cancel')}
        </button>
      </div>
    </form>
  );
}
