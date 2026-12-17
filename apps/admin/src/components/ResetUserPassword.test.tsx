import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { apiClient, ApiError } from '../api/client';
import { initI18n } from '../i18n';
import { ResetUserPassword } from './ResetUserPassword';

beforeEach(() => initI18n('en'));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test('an administrator sets a new password with a reason and the form clears afterwards', async () => {
  const post = vi.spyOn(apiClient, 'post').mockResolvedValue(undefined);
  render(<ResetUserPassword userId="farmer-1" />);
  const user = userEvent.setup();
  const submit = screen.getByRole('button', { name: 'Set new password' });
  await user.type(screen.getByLabelText('New password'), 'short');
  await user.type(screen.getByLabelText('Reason for the reset'), 'Phoned support');
  expect(submit).toBeDisabled();
  await user.type(screen.getByLabelText('New password'), '-but-now-long');
  await user.click(submit);
  expect(await screen.findByRole('status')).toHaveTextContent(/signed out on every device/);
  expect(post).toHaveBeenCalledExactlyOnceWith('/v1/admin/users/farmer-1/password', {
    password: 'short-but-now-long',
    reason: 'Phoned support',
  });
  expect(screen.getByLabelText('New password')).toHaveValue('');
});

test('a refused reset shows the server reason and keeps the entered values', async () => {
  vi.spyOn(apiClient, 'post').mockRejectedValue(
    new ApiError(403, {
      error: { code: 'forbidden', message: 'Operator passwords cannot be reset here.' },
    }),
  );
  render(<ResetUserPassword userId="operator-1" />);
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('New password'), 'long-enough-password');
  await user.type(screen.getByLabelText('Reason for the reset'), 'Testing');
  await user.click(screen.getByRole('button', { name: 'Set new password' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/cannot be reset here/);
  expect(screen.getByLabelText('New password')).toHaveValue('long-enough-password');
});
