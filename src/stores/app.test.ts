import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAppStore } from './app';

function resetStore() {
  useAppStore.setState({
    view: 'dashboard', projectId: null, paletteOpen: false, sidebarCollapsed: false,
    projects: [], projectsLoaded: false, projectsLoading: false,
    toasts: [], confirmState: null, confirmBusy: false,
  });
}

beforeEach(resetStore);

describe('app navigation store', () => {
  it('navigates between modules without losing the selected project', () => {
    useAppStore.getState().setProjectId('project-1');
    useAppStore.getState().navigate('projects');
    expect(useAppStore.getState().view).toBe('projects');
    expect(useAppStore.getState().projectId).toBe('project-1');
    useAppStore.getState().openProject('project-2');
    expect(useAppStore.getState().view).toBe('project');
    expect(useAppStore.getState().projectId).toBe('project-2');
  });

  it('toggles the sidebar and command palette', () => {
    expect(useAppStore.getState().sidebarCollapsed).toBe(false);
    useAppStore.getState().toggleSidebar();
    expect(useAppStore.getState().sidebarCollapsed).toBe(true);
    useAppStore.getState().setPaletteOpen(true);
    expect(useAppStore.getState().paletteOpen).toBe(true);
  });
});

describe('confirmation workflow', () => {
  it('runs the requested action and closes on success', async () => {
    const action = vi.fn().mockResolvedValue(undefined);
    useAppStore.getState().requestConfirm({ title: 'Push?', message: 'Remote changes', confirmLabel: 'Push', action });
    expect(useAppStore.getState().confirmState?.title).toBe('Push?');
    await useAppStore.getState().runConfirm();
    expect(action).toHaveBeenCalledOnce();
    expect(useAppStore.getState().confirmState).toBeNull();
    expect(useAppStore.getState().confirmBusy).toBe(false);
  });

  it('keeps the dialog visible and reports an error when the action fails', async () => {
    useAppStore.getState().requestConfirm({
      title: 'Delete?', message: 'Cannot undo', danger: true,
      action: async () => { throw new Error('Access denied'); },
    });
    await useAppStore.getState().runConfirm();
    expect(useAppStore.getState().confirmState?.title).toBe('Delete?');
    expect(useAppStore.getState().confirmBusy).toBe(false);
    expect(useAppStore.getState().toasts[0]?.message).toContain('Access denied');
    expect(useAppStore.getState().toasts[0]?.kind).toBe('error');
  });
});

describe('toasts', () => {
  it('can be dismissed by id', () => {
    useAppStore.getState().notify('info', 'Workspace refreshed');
    const toast = useAppStore.getState().toasts[0];
    expect(toast.message).toBe('Workspace refreshed');
    useAppStore.getState().dismissToast(toast.id);
    expect(useAppStore.getState().toasts).toHaveLength(0);
  });
});
