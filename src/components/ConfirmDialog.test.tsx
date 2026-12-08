import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfirmDialog } from './ConfirmDialog';
import { useAppStore } from '../stores/app';

beforeEach(() => {
  useAppStore.setState({ confirmState: null, confirmBusy: false, toasts: [] });
});

describe('ConfirmDialog', () => {
  it('renders nothing without a pending confirmation', () => {
    const { container } = render(<ConfirmDialog />);
    expect(container).toBeEmptyDOMElement();
  });

  it('runs the action only after the user confirms', async () => {
    const action = vi.fn().mockResolvedValue(undefined);
    useAppStore.getState().requestConfirm({ title: 'Push to origin?', message: 'This publishes your commits.', confirmLabel: 'Push now', action });
    render(<ConfirmDialog />);
    expect(action).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Push now' }));
    expect(action).toHaveBeenCalledOnce();
    expect(useAppStore.getState().confirmState).toBeNull();
  });

  it('can be cancelled without running the action', async () => {
    const action = vi.fn();
    useAppStore.getState().requestConfirm({ title: 'Delete?', message: 'Gone forever', action });
    render(<ConfirmDialog />);
    await userEvent.click(screen.getByRole('button', { name: /cancel/i }));
    expect(action).not.toHaveBeenCalled();
    expect(useAppStore.getState().confirmState).toBeNull();
  });
});
