import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiClient, ApiError } from '../api/client';
import { initI18n } from '../i18n';
import { FarmRecords } from './FarmRecords';

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/farms/farm-1">{children}</a>,
  useParams: () => ({ farmId: 'farm-1' }),
}));

const ewe = { id: 'ewe-1', tagNumber: '1', classLabel: 'M1', name: null, sex: 'female' };
const weight = {
  id: 'w-1',
  animalId: 'ewe-1',
  date: '2026-12-01T00:00:00.000Z',
  kg: 40,
  method: 'scale',
};
const treatment = {
  id: 'h-1',
  animalId: 'ewe-1',
  date: '2026-12-19T00:00:00.000Z',
  type: 'treatment',
  productName: 'Oxytetracycline',
  administeredBy: 'Vet',
  withholdMeatUntil: '2027-01-16T00:00:00.000Z',
};

beforeEach(async () => {
  await initI18n('ar');
  vi.spyOn(apiClient, 'get').mockImplementation(async (path: string) => {
    if (path.includes('/records/weights')) return { records: [weight], total: 1 };
    if (path.includes('/records/healthEvents')) return { records: [treatment], total: 1 };
    if (path.includes('/records/')) return { records: [], total: 0 };
    if (path.endsWith('/groups')) return { groups: [] };
    if (path.endsWith('/health/products')) return { products: [] };
    return { animals: [ewe], total: 1 };
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <FarmRecords />
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

describe('farm records', () => {
  test('a correction sends only the changed field with its reason', async () => {
    const patch = vi.spyOn(apiClient, 'patch').mockResolvedValue({});
    const user = mount();
    await user.selectOptions(screen.getByLabelText('نوع السجل'), 'weights');
    const row = (await screen.findByText('M1')).closest('tr')!;
    await user.click(within(row).getByRole('button', { name: 'تعديل' }));
    const kg = screen.getByLabelText('الوزن (كغ)');
    await user.clear(kg);
    await user.type(kg, '42.5');
    await user.type(screen.getByLabelText('سبب التغيير'), 'خطأ في الميزان');
    await user.click(screen.getByRole('button', { name: 'حفظ' }));
    await waitFor(() =>
      expect(patch).toHaveBeenCalledExactlyOnceWith('/v1/admin/farms/farm-1/records/weights/w-1', {
        reason: 'خطأ في الميزان',
        changes: { kg: 42.5 },
      }),
    );
  });

  test('a treatment still in withdrawal explains why it cannot be deleted', async () => {
    vi.spyOn(apiClient, 'post').mockRejectedValue(
      new ApiError(409, {
        error: { code: 'conflict', message: 'x', details: { reason: 'activeWithdrawal' } },
      }),
    );
    const user = mount();
    await user.selectOptions(screen.getByLabelText('نوع السجل'), 'healthEvents');
    const row = (await screen.findByText('Oxytetracycline')).closest('tr')!;
    await user.click(within(row).getByRole('button', { name: 'حذف' }));
    await user.type(screen.getByLabelText('سبب التغيير'), 'إدخال خاطئ');
    await user.click(
      within(screen.getByRole('heading', { name: 'حذف السجل' }).closest('form')!).getByRole(
        'button',
        { name: 'حذف' },
      ),
    );
    expect(await screen.findByText(/فترة الأمان لهذا العلاج ما زالت سارية/)).toBeInTheDocument();
  });

  test('adding a record uses the farm route and carries the encoded reason', async () => {
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('{"id":"w-2"}', { status: 201 }));
    const user = mount();
    await user.selectOptions(screen.getByLabelText('نوع السجل'), 'weights');
    await user.click(await screen.findByRole('button', { name: 'تسجيل وزن' }));
    await user.selectOptions(screen.getByLabelText('الحيوان'), 'ewe-1');
    await user.type(screen.getByLabelText('الوزن (كغ)'), '38');
    await user.type(screen.getByLabelText('سبب التغيير'), 'طلب المالك');
    await user.click(screen.getByRole('button', { name: 'حفظ' }));
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('/v1/farms/farm-1/weights');
    expect((init!.headers as Record<string, string>)['x-nasl-admin-reason']).toBe(
      encodeURIComponent('طلب المالك'),
    );
    expect(JSON.parse(String(init!.body))).toMatchObject({
      animalId: 'ewe-1',
      kg: 38,
      method: 'scale',
    });
  });
});
