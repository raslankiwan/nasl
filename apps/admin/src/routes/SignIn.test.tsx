import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { initI18n } from '../i18n';
import { apiClient, ApiError } from '../api/client';
import * as passkeys from '../auth/passkeys';
import { SignIn } from './SignIn';

beforeEach(() => initI18n('en'));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test('administrator sign-in explains invitation-only access and has no registration control', () => {
  render(<SignIn signIn={vi.fn()} />);
  expect(screen.getByText(/Administrator access is by email invitation only/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Create an account/ })).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Full name')).not.toBeInTheDocument();
});

test('email or username login retains the form and localizes pending errors', async () => {
  const signIn = vi
    .fn()
    .mockRejectedValue(
      new ApiError(403, { error: { code: 'account_pending', message: 'raw error' } }),
    );
  render(<SignIn signIn={signIn} />);
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('Email or username'), ' farmer_1 ');
  await user.type(screen.getByLabelText('Password'), 'test-only-password');
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  await waitFor(() =>
    expect(signIn).toHaveBeenCalledExactlyOnceWith('farmer_1', 'test-only-password'),
  );
  expect(await screen.findByRole('alert')).toHaveTextContent(/approval/);
  expect(screen.queryByText('raw error')).not.toBeInTheDocument();
});

test('supported devices offer passkey sign-in and cancellation keeps password login available', async () => {
  vi.spyOn(passkeys, 'passkeysAvailable').mockResolvedValue(true);
  const signInWithPasskey = vi.fn().mockRejectedValue(new Error('cancelled'));
  const signIn = vi.fn();
  render(<SignIn signIn={signIn} signInWithPasskey={signInWithPasskey} />);
  await userEvent.click(await screen.findByRole('button', { name: /Face ID/ }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/use your password/);
  expect(signInWithPasskey).toHaveBeenCalledOnce();
  expect(signIn).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Password')).toBeEnabled();
});

test('forgot password emails a code, then saves the new password and returns to sign-in', async () => {
  const post = vi
    .spyOn(apiClient, 'post')
    .mockResolvedValueOnce({ resetId: 'reset-1' })
    .mockResolvedValueOnce({ reset: true });
  render(<SignIn signIn={vi.fn()} />);
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('Email or username'), 'ops@example.test');
  await user.click(screen.getByRole('button', { name: 'Forgot password?' }));
  expect(screen.getByLabelText('Email address')).toHaveValue('ops@example.test');
  await user.click(screen.getByRole('button', { name: 'Email me a code' }));
  await user.type(await screen.findByLabelText('Reset code'), '١٢٣٤٥٦');
  await user.type(screen.getByLabelText('New password'), 'a-new-passphrase');
  await user.type(screen.getByLabelText('Confirm password'), 'a-different-one');
  await user.click(screen.getByRole('button', { name: 'Save new password' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/do not match/);
  await user.clear(screen.getByLabelText('Confirm password'));
  await user.type(screen.getByLabelText('Confirm password'), 'a-new-passphrase');
  await user.click(screen.getByRole('button', { name: 'Save new password' }));
  expect(await screen.findByRole('status')).toHaveTextContent(/new password/);
  expect(post).toHaveBeenNthCalledWith(1, '/v1/auth/password/forgot', {
    email: 'ops@example.test',
  });
  expect(post).toHaveBeenNthCalledWith(2, '/v1/auth/password/reset', {
    resetId: 'reset-1',
    code: '123456',
    password: 'a-new-passphrase',
  });
  expect(screen.getByLabelText('Password')).toBeInTheDocument();
});
