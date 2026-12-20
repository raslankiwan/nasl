import {
  ANIMAL_CLASSES,
  ANIMAL_STATUSES,
  HEALTH_EVENT_TYPES,
  MILK_ROUTES,
  ROUTES,
  SEXES,
  SPECIES,
} from '@nasl/shared';

/**
 * What the console knows about each kind of farm record: how to show it, how to add one through
 * the farm's own route, and which fields an administrator may correct.
 *
 * The editable fields mirror the server's list in `adminFarmData.routes.ts`, which is the
 * authority: anything left out there (a treatment's date, product or withdrawal) is refused.
 */

export type FieldKind =
  | 'text'
  | 'number'
  | 'date'
  | 'checkbox'
  | 'select'
  | 'animal'
  | 'animals'
  | 'group'
  | 'product'
  | 'offspring';

export interface FieldDef {
  name: string;
  /** Key under `admin:fields`. Defaults to the name. */
  label?: string;
  kind: FieldKind;
  options?: readonly string[];
  /** i18n prefix for option labels, such as `animals:sexValues`. */
  labels?: string;
  required?: boolean;
  /** Limit an animal picker to one sex. */
  sex?: 'female' | 'male';
}

export interface CreateSpec {
  /** Key under `admin:createKinds`. */
  kind: string;
  /** Path under `/v1/farms/:farmId`. */
  path: string;
  fields: FieldDef[];
  /** Shape the form values into the route's body when they differ. */
  toBody?: (values: Record<string, unknown>) => Record<string, unknown>;
}

export interface RecordType {
  name: string;
  columns: FieldDef[];
  create: CreateSpec[];
  edit: FieldDef[];
  /** Edit and delete through the farm's own routes rather than the console's correction route. */
  farmRoute?: string;
}

const GROUP_TYPES = [
  'pen',
  'pasture',
  'breeding',
  'drop',
  'hospital',
  'weaning',
  'fattening',
] as const;
const MATING_METHODS = ['natural', 'ai'] as const;
const CHECK_METHODS = ['ultrasound', 'palpation', 'observation'] as const;
const CHECK_RESULTS = ['pregnant', 'open', 'uncertain'] as const;
const BIRTH_TYPES = ['single', 'twin', 'triplet', 'quad'] as const;
const WEIGHT_METHODS = ['scale', 'tape', 'estimate'] as const;
const EXPENSE_CATEGORIES = [
  'feed',
  'veterinary',
  'labour',
  'transport',
  'equipment',
  'other',
] as const;
const TRANSACTION_TYPES = ['sale', 'purchase', 'expense', 'income'] as const;
const MILK_SESSIONS = ['morning', 'evening', 'day'] as const;
const DOSE_UNITS = ['ml', 'g', 'dose', 'tablet'] as const;

const f = {
  date: { name: 'date', kind: 'date', required: true },
  notes: { name: 'notes', kind: 'text' },
  note: { name: 'note', kind: 'text' },
  animal: { name: 'animalId', label: 'animal', kind: 'animal', required: true },
  animals: { name: 'animalIds', label: 'animals', kind: 'animals', required: true },
  dam: { name: 'damId', label: 'dam', kind: 'animal', sex: 'female', required: true },
  sire: { name: 'sireId', label: 'sire', kind: 'animal', sex: 'male' },
  paid: { name: 'paid', kind: 'checkbox' },
} satisfies Record<string, FieldDef>;

const select = (
  name: string,
  options: readonly string[],
  labels: string,
  extra: Partial<FieldDef> = {},
): FieldDef => ({ name, kind: 'select', options, labels, ...extra });

const healthEdit: FieldDef[] = [
  select('type', HEALTH_EVENT_TYPES, 'health:eventTypes', { label: 'eventType', required: true }),
  { name: 'doseValue', label: 'dose', kind: 'number' },
  { name: 'doseUnit', kind: 'text' },
  select('route', ROUTES, 'health:routes'),
  { name: 'batchNo', kind: 'text' },
  { name: 'administeredBy', kind: 'text', required: true },
  { name: 'cost', kind: 'number' },
  f.notes,
];

export const RECORD_TYPES: RecordType[] = [
  {
    name: 'animals',
    farmRoute: 'animals',
    columns: [
      { name: 'classLabel', label: 'tagNumber', kind: 'text' },
      { name: 'name', kind: 'text' },
      select('species', SPECIES, 'animals:speciesValues'),
      select('sex', SEXES, 'animals:sexValues'),
      { name: 'dateOfBirth', kind: 'date' },
      select('status', ANIMAL_STATUSES, 'animals:statusValues'),
    ],
    create: [
      {
        kind: 'animal',
        path: 'animals',
        fields: [
          select('species', SPECIES, 'animals:speciesValues', { required: true }),
          select('sex', SEXES, 'animals:sexValues', { required: true }),
          select('classification', ANIMAL_CLASSES, 'admin:classValues', { required: true }),
          { name: 'name', kind: 'text' },
          { name: 'dateOfBirth', kind: 'date' },
          { name: 'colour', kind: 'text' },
          { ...f.dam, required: false },
          f.sire,
        ],
      },
    ],
    edit: [
      { name: 'name', kind: 'text' },
      { name: 'dateOfBirth', kind: 'date' },
      { name: 'colour', kind: 'text' },
      { name: 'eid', kind: 'text' },
      { ...f.dam, required: false },
      f.sire,
      select('status', ANIMAL_STATUSES, 'animals:statusValues'),
    ],
  },
  {
    name: 'groups',
    farmRoute: 'groups',
    columns: [
      { name: 'name', label: 'groupName', kind: 'text' },
      select('type', GROUP_TYPES, 'pens:types', { label: 'groupType' }),
      { name: 'capacity', kind: 'number' },
    ],
    create: [
      {
        kind: 'group',
        path: 'groups',
        fields: [
          { name: 'name', label: 'groupName', kind: 'text', required: true },
          select('type', GROUP_TYPES, 'pens:types', { label: 'groupType', required: true }),
          { name: 'capacity', kind: 'number' },
        ],
      },
    ],
    edit: [
      { name: 'name', label: 'groupName', kind: 'text', required: true },
      select('type', GROUP_TYPES, 'pens:types', { label: 'groupType', required: true }),
      { name: 'capacity', kind: 'number' },
    ],
  },
  {
    name: 'movements',
    columns: [
      f.date,
      f.animal,
      { name: 'fromGroupId', label: 'fromGroup', kind: 'group' },
      { name: 'toGroupId', label: 'toGroup', kind: 'group' },
      { name: 'reason', label: 'moveReason', kind: 'text' },
    ],
    create: [
      {
        kind: 'move',
        path: 'groups/move',
        fields: [
          f.animals,
          { name: 'toGroupId', label: 'toGroup', kind: 'group' },
          f.date,
          { name: 'reason', label: 'moveReason', kind: 'text' },
        ],
        toBody: (v) => ({ ...v, toGroupId: v.toGroupId ?? null }),
      },
    ],
    edit: [f.date, { name: 'reason', label: 'moveReason', kind: 'text' }],
  },
  {
    name: 'matings',
    columns: [
      { name: 'startDate', kind: 'date' },
      f.dam,
      f.sire,
      select('method', MATING_METHODS, 'breeding:methods'),
      { name: 'expectedDueDate', label: 'dueDate', kind: 'date' },
    ],
    create: [
      {
        kind: 'mating',
        path: 'breeding/matings',
        fields: [
          f.dam,
          f.sire,
          select('method', MATING_METHODS, 'breeding:methods', { required: true }),
          { name: 'startDate', kind: 'date', required: true },
          { name: 'endDate', kind: 'date' },
          f.notes,
        ],
      },
    ],
    edit: [
      select('method', MATING_METHODS, 'breeding:methods', { required: true }),
      { name: 'endDate', kind: 'date' },
      { name: 'sireUncertain', kind: 'checkbox' },
      f.notes,
    ],
  },
  {
    name: 'pregnancyChecks',
    columns: [
      f.date,
      f.dam,
      select('method', CHECK_METHODS, 'breeding:checkMethods'),
      select('result', CHECK_RESULTS, 'breeding:checkResults'),
      { name: 'fetusCount', kind: 'number' },
    ],
    create: [
      {
        kind: 'check',
        path: 'breeding/pregnancy-checks',
        fields: [
          f.dam,
          f.date,
          select('method', CHECK_METHODS, 'breeding:checkMethods', { required: true }),
          select('result', CHECK_RESULTS, 'breeding:checkResults', { required: true }),
          { name: 'fetusCount', kind: 'number' },
        ],
      },
    ],
    edit: [
      f.date,
      select('method', CHECK_METHODS, 'breeding:checkMethods', { required: true }),
      select('result', CHECK_RESULTS, 'breeding:checkResults', { required: true }),
      { name: 'fetusCount', kind: 'number' },
    ],
  },
  {
    name: 'births',
    columns: [
      f.date,
      f.dam,
      select('birthType', BIRTH_TYPES, 'breeding:birthTypes'),
      { name: 'assisted', kind: 'checkbox' },
    ],
    create: [
      {
        kind: 'birth',
        path: 'breeding/births',
        fields: [
          f.dam,
          f.date,
          { name: 'assisted', kind: 'checkbox' },
          { name: 'difficulty', kind: 'number' },
          { name: 'offspring', kind: 'offspring', required: true },
          f.notes,
        ],
      },
    ],
    edit: [
      f.date,
      { name: 'assisted', kind: 'checkbox' },
      { name: 'difficulty', kind: 'number', required: true },
      { name: 'mothering', kind: 'number' },
      f.notes,
    ],
  },
  {
    name: 'weanings',
    columns: [f.date, f.dam],
    create: [{ kind: 'weaning', path: 'breeding/weanings', fields: [f.dam, f.date] }],
    edit: [f.date],
  },
  {
    name: 'abortions',
    columns: [f.date, f.dam, { name: 'suspectedCause', kind: 'text' }],
    create: [
      {
        kind: 'abortion',
        path: 'breeding/abortions',
        fields: [f.dam, f.date, { name: 'suspectedCause', kind: 'text' }],
      },
    ],
    edit: [f.date, { name: 'suspectedCause', kind: 'text' }],
  },
  {
    name: 'healthEvents',
    columns: [
      f.date,
      f.animal,
      select('type', HEALTH_EVENT_TYPES, 'health:eventTypes', { label: 'eventType' }),
      { name: 'productName', label: 'product', kind: 'text' },
      { name: 'withholdMeatUntil', kind: 'date' },
      { name: 'withholdMilkUntil', kind: 'date' },
    ],
    create: [
      {
        kind: 'treatment',
        path: 'health/treatments',
        fields: [
          f.animals,
          f.date,
          { name: 'productId', label: 'product', kind: 'product' },
          ...healthEdit,
        ],
      },
    ],
    edit: healthEdit,
  },
  {
    name: 'weights',
    columns: [
      f.date,
      f.animal,
      { name: 'kg', kind: 'number' },
      select('method', WEIGHT_METHODS, 'animals:weightMethods'),
    ],
    create: [
      {
        kind: 'weight',
        path: 'weights',
        fields: [
          f.animal,
          f.date,
          { name: 'kg', kind: 'number', required: true },
          select('method', WEIGHT_METHODS, 'animals:weightMethods', { required: true }),
        ],
      },
    ],
    edit: [
      f.date,
      { name: 'kg', kind: 'number', required: true },
      select('method', WEIGHT_METHODS, 'animals:weightMethods', { required: true }),
    ],
  },
  {
    name: 'transactions',
    columns: [
      f.date,
      select('type', TRANSACTION_TYPES, 'admin:transactionTypes', { label: 'transactionType' }),
      select('category', EXPENSE_CATEGORIES, 'admin:expenseCategories'),
      { name: 'amount', kind: 'number' },
      { name: 'animalIds', label: 'animals', kind: 'animals' },
      f.paid,
    ],
    create: [
      {
        kind: 'expense',
        path: 'finance/expenses',
        fields: [
          select('category', EXPENSE_CATEGORIES, 'admin:expenseCategories', { required: true }),
          { name: 'amount', kind: 'number', required: true },
          f.date,
          f.note,
        ],
      },
      {
        kind: 'sale',
        path: 'finance/sales',
        fields: [
          f.animals,
          { name: 'amount', kind: 'number', required: true },
          f.date,
          { name: 'counterparty', kind: 'text' },
          f.note,
          f.paid,
        ],
      },
    ],
    edit: [
      f.date,
      { name: 'amount', kind: 'number', required: true },
      select('category', EXPENSE_CATEGORIES, 'admin:expenseCategories'),
      { name: 'counterparty', kind: 'text' },
      f.note,
      f.paid,
    ],
  },
  {
    name: 'feedLogs',
    columns: [
      f.date,
      { name: 'feedType', kind: 'text' },
      { name: 'qtyKg', kind: 'number' },
      { name: 'cost', kind: 'number' },
    ],
    create: [
      {
        kind: 'feed',
        path: 'finance/feed',
        fields: [
          f.date,
          { name: 'feedType', kind: 'text', required: true },
          { name: 'qtyKg', kind: 'number', required: true },
          { name: 'cost', kind: 'number' },
        ],
      },
    ],
    edit: [
      f.date,
      { name: 'feedType', kind: 'text', required: true },
      { name: 'qtyKg', kind: 'number', required: true },
      { name: 'cost', kind: 'number' },
    ],
  },
  {
    name: 'milkTestDays',
    columns: [f.date, f.animal, { name: 'kg', kind: 'number' }],
    create: [
      {
        kind: 'testDay',
        path: 'milk/test-days',
        fields: [
          { ...f.animal, sex: 'female' },
          f.date,
          { name: 'kg', kind: 'number', required: true },
        ],
        toBody: (v) => ({ date: v.date, entries: [{ animalId: v.animalId, kg: v.kg }] }),
      },
    ],
    edit: [f.date, { name: 'kg', kind: 'number', required: true }],
  },
  {
    name: 'milkCollections',
    columns: [
      f.date,
      select('session', MILK_SESSIONS, 'milk:sessions'),
      { name: 'qtyKg', kind: 'number' },
      f.note,
    ],
    create: [
      {
        kind: 'collection',
        path: 'milk/collections',
        fields: [
          f.date,
          select('session', MILK_SESSIONS, 'milk:sessions', { required: true }),
          { name: 'qtyKg', kind: 'number', required: true },
          f.note,
        ],
      },
    ],
    edit: [
      f.date,
      select('session', MILK_SESSIONS, 'milk:sessions', { required: true }),
      { name: 'qtyKg', kind: 'number', required: true },
      f.note,
    ],
  },
  {
    name: 'milkDispositions',
    columns: [
      f.date,
      select('route', MILK_ROUTES, 'milk:routes', { label: 'milkRoute' }),
      { name: 'milkKg', kind: 'number' },
      { name: 'revenue', kind: 'number' },
      f.paid,
    ],
    create: [
      {
        kind: 'disposition',
        path: 'milk/dispositions',
        fields: [
          f.date,
          select('route', MILK_ROUTES, 'milk:routes', { label: 'milkRoute', required: true }),
          { name: 'milkKg', kind: 'number', required: true },
          { name: 'outputKg', kind: 'number' },
          { name: 'revenue', kind: 'number' },
          f.paid,
          { name: 'buyer', kind: 'text' },
          f.note,
        ],
      },
    ],
    edit: [
      f.date,
      select('route', MILK_ROUTES, 'milk:routes', { label: 'milkRoute', required: true }),
      { name: 'milkKg', kind: 'number', required: true },
      { name: 'outputKg', kind: 'number' },
      { name: 'revenue', kind: 'number' },
      f.paid,
      { name: 'buyer', kind: 'text' },
      f.note,
    ],
  },
  {
    name: 'inventory',
    columns: [
      { name: 'productName', label: 'product', kind: 'text' },
      { name: 'batchNo', kind: 'text' },
      { name: 'expiry', kind: 'date' },
      { name: 'qtyRemaining', kind: 'number' },
      select('unit', DOSE_UNITS, 'admin:doseUnits'),
    ],
    create: [
      {
        kind: 'stock',
        path: 'inventory',
        fields: [
          { name: 'productId', label: 'product', kind: 'product', required: true },
          { name: 'batchNo', kind: 'text', required: true },
          { name: 'expiry', kind: 'date', required: true },
          { name: 'quantity', kind: 'number', required: true },
          select('unit', DOSE_UNITS, 'admin:doseUnits', { required: true }),
          { name: 'unitCost', kind: 'number' },
          { name: 'supplier', kind: 'text' },
        ],
      },
    ],
    edit: [
      { name: 'batchNo', kind: 'text', required: true },
      { name: 'expiry', kind: 'date', required: true },
      { name: 'qtyRemaining', kind: 'number', required: true },
      select('unit', DOSE_UNITS, 'admin:doseUnits', { required: true }),
      { name: 'unitCost', kind: 'number' },
      { name: 'supplier', kind: 'text' },
    ],
  },
];
