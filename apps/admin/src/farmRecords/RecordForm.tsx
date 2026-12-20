import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { FieldDef } from './recordTypes';
import type { Lookups } from './lookups';

export type FormValues = Record<string, unknown>;

interface Offspring {
  sex: string;
  outcome: string;
  birthWeightKg: string;
}

/** Initial form values from a stored record: dates as YYYY-MM-DD, everything else as typed. */
export function valuesFrom(record: Record<string, unknown>, fields: FieldDef[]): FormValues {
  const values: FormValues = {};
  for (const field of fields) {
    const value = record[field.name];
    if (value === null || value === undefined)
      values[field.name] = field.kind === 'checkbox' ? false : '';
    else if (field.kind === 'date') values[field.name] = String(value).slice(0, 10);
    else if (field.kind === 'number') values[field.name] = String(value);
    else values[field.name] = value;
  }
  return values;
}

/** Turn one form value into what the API expects. Empty becomes null. */
export function toApiValue(field: FieldDef, value: unknown): unknown {
  if (field.kind === 'checkbox') return Boolean(value);
  if (field.kind === 'animals') return Array.isArray(value) ? value : [];
  if (field.kind === 'offspring')
    return (value as Offspring[]).map((o) => ({
      sex: o.sex,
      outcome: o.outcome,
      ...(o.birthWeightKg ? { birthWeightKg: Number(o.birthWeightKg) } : {}),
    }));
  if (value === '' || value === null || value === undefined) return null;
  if (field.kind === 'number') return Number(value);
  return value;
}

export function RecordForm({
  title,
  fields,
  initial,
  lookups,
  submitLabel,
  pending,
  error,
  onSubmit,
  onCancel,
}: {
  title: string;
  fields: FieldDef[];
  initial: FormValues;
  lookups: Lookups;
  submitLabel: string;
  pending: boolean;
  error: string | null;
  onSubmit: (values: FormValues, reason: string) => void;
  onCancel: () => void;
}) {
  const { t, i18n } = useTranslation(['admin', 'common']);
  const tx = t as unknown as (key: string, options?: Record<string, unknown>) => string;
  const arabic = i18n.resolvedLanguage !== 'en';
  const [values, setValues] = useState<FormValues>(initial);
  const [reason, setReason] = useState('');
  const set = (name: string, value: unknown) => setValues((prev) => ({ ...prev, [name]: value }));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit(values, reason);
  };

  const input = (field: FieldDef) => {
    const id = `record-${field.name}`;
    const value = values[field.name];
    switch (field.kind) {
      case 'checkbox':
        return (
          <input
            id={id}
            type="checkbox"
            checked={Boolean(value)}
            onChange={(e) => set(field.name, e.target.checked)}
          />
        );
      case 'select':
        return (
          <select
            id={id}
            value={String(value ?? '')}
            required={field.required}
            onChange={(e) => set(field.name, e.target.value)}
          >
            <option value="">—</option>
            {field.options?.map((option) => (
              <option key={option} value={option}>
                {field.labels ? tx(`${field.labels}.${option}`) : option}
              </option>
            ))}
          </select>
        );
      case 'animal':
      case 'animals': {
        const choices = lookups.animals.filter((a) => !field.sex || a.sex === field.sex);
        const multiple = field.kind === 'animals';
        return (
          <select
            id={id}
            multiple={multiple}
            size={multiple ? 6 : undefined}
            required={field.required}
            value={multiple ? ((value as string[] | undefined) ?? []) : String(value ?? '')}
            onChange={(e) =>
              set(
                field.name,
                multiple ? Array.from(e.target.selectedOptions, (o) => o.value) : e.target.value,
              )
            }
          >
            {multiple ? null : <option value="">—</option>}
            {choices.map((a) => (
              <option key={a.id} value={a.id}>
                {lookups.animalLabel(a.id)}
              </option>
            ))}
          </select>
        );
      }
      case 'group':
        return (
          <select
            id={id}
            value={String(value ?? '')}
            onChange={(e) => set(field.name, e.target.value)}
          >
            <option value="">—</option>
            {lookups.groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        );
      case 'product':
        return (
          <select
            id={id}
            value={String(value ?? '')}
            required={field.required}
            onChange={(e) => set(field.name, e.target.value)}
          >
            <option value="">—</option>
            {lookups.products.map((p) => (
              <option key={p.id} value={p.id}>
                {arabic ? p.nameAr : p.nameEn}
              </option>
            ))}
          </select>
        );
      case 'offspring': {
        const list = (value as Offspring[] | undefined) ?? [];
        const update = (index: number, patch: Partial<Offspring>) =>
          set(
            field.name,
            list.map((o, i) => (i === index ? { ...o, ...patch } : o)),
          );
        return (
          <div>
            {list.map((o, index) => (
              <fieldset key={index}>
                <legend>{tx('admin:offspringNumber', { number: index + 1 })}</legend>
                <div className="form-grid">
                  <div className="field">
                    <label htmlFor={`${id}-${index}-sex`}>{tx('admin:fields.sex')}</label>
                    <select
                      id={`${id}-${index}-sex`}
                      value={o.sex}
                      onChange={(e) => update(index, { sex: e.target.value })}
                    >
                      <option value="female">{tx('animals:sexValues.female')}</option>
                      <option value="male">{tx('animals:sexValues.male')}</option>
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor={`${id}-${index}-outcome`}>{tx('admin:fields.outcome')}</label>
                    <select
                      id={`${id}-${index}-outcome`}
                      value={o.outcome}
                      onChange={(e) => update(index, { outcome: e.target.value })}
                    >
                      {['live', 'stillborn', 'died24h'].map((outcome) => (
                        <option key={outcome} value={outcome}>
                          {tx(`breeding:outcomes.${outcome}`)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor={`${id}-${index}-kg`}>{tx('admin:fields.birthWeightKg')}</label>
                    <input
                      id={`${id}-${index}-kg`}
                      type="number"
                      step="0.1"
                      min="0"
                      value={o.birthWeightKg}
                      onChange={(e) => update(index, { birthWeightKg: e.target.value })}
                    />
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    set(
                      field.name,
                      list.filter((_, i) => i !== index),
                    )
                  }
                >
                  {tx('admin:removeOffspring')}
                </button>
              </fieldset>
            ))}
            <button
              type="button"
              disabled={list.length >= 6}
              onClick={() =>
                set(field.name, [...list, { sex: 'female', outcome: 'live', birthWeightKg: '' }])
              }
            >
              {tx('admin:addOffspring')}
            </button>
          </div>
        );
      }
      default:
        return (
          <input
            id={id}
            type={field.kind === 'number' ? 'number' : field.kind === 'date' ? 'date' : 'text'}
            step={field.kind === 'number' ? 'any' : undefined}
            min={field.kind === 'number' ? 0 : undefined}
            value={String(value ?? '')}
            required={field.required}
            onChange={(e) => set(field.name, e.target.value)}
          />
        );
    }
  };

  const offspringMissing = fields.some(
    (field) =>
      field.kind === 'offspring' &&
      field.required &&
      ((values[field.name] as unknown[] | undefined) ?? []).length === 0,
  );

  return (
    <form className="card" style={{ marginBlockEnd: 20 }} onSubmit={submit}>
      <h2 style={{ marginBlockStart: 0, fontSize: '1rem' }}>{title}</h2>
      {error ? (
        <div className="notice danger" role="alert">
          {error}
        </div>
      ) : null}
      <div className="form-grid">
        {fields.map((field) => (
          <div className="field" key={field.name}>
            <label htmlFor={`record-${field.name}`}>
              {tx(`admin:fields.${field.label ?? field.name}`)}
            </label>
            {input(field)}
          </div>
        ))}
        <div className="field">
          <label htmlFor="record-reason">{tx('admin:changeReason')}</label>
          <input
            id="record-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            minLength={3}
            maxLength={300}
            required
          />
          <span className="hint">{tx('admin:reasonHint')}</span>
        </div>
      </div>
      <div className="page-actions">
        <button
          className="primary"
          type="submit"
          disabled={pending || reason.trim().length < 3 || offspringMissing}
        >
          {submitLabel}
        </button>
        <button type="button" onClick={onCancel}>
          {tx('common:cancel')}
        </button>
      </div>
    </form>
  );
}
