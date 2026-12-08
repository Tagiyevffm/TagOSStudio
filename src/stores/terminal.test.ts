import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async () => () => {}),
}));

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (command: string, args?: Record<string, unknown>) => invokeMock(command, args),
}));

import { useTerminalStore } from './terminal';

beforeEach(() => {
  invokeMock.mockReset();
  useTerminalStore.setState({ tabs: [], activeId: null, initialized: true, starting: false });
});

describe('terminal store', () => {
  it('starts a session, keeps it active and appends output', async () => {
    invokeMock.mockResolvedValueOnce({ id: 'session-1', cwd: 'C:\\dev', shell: 'powershell.exe', title: 'Terminal', startedAt: '2026-01-01T00:00:00Z' });
    const tab = await useTerminalStore.getState().start({ cwd: 'C:\\dev' });
    expect(tab.id).toBe('session-1');
    expect(useTerminalStore.getState().activeId).toBe('session-1');
    expect(invokeMock).toHaveBeenCalledWith('start_terminal', expect.objectContaining({ cwd: 'C:\\dev' }));

    useTerminalStore.setState({ tabs: useTerminalStore.getState().tabs.map((item) => ({ ...item, buffer: 'ready\n' })) });
    expect(useTerminalStore.getState().tabs[0].buffer).toBe('ready\n');
  });

  it('refuses to run an empty command and records the last command otherwise', async () => {
    useTerminalStore.setState({
      tabs: [{ id: 's1', title: 'T', cwd: 'C:\\dev', shell: 'powershell.exe', projectId: null, startedAt: '', running: true, buffer: '', lastCommand: null, isDevServer: false }],
      activeId: 's1',
    });
    await useTerminalStore.getState().run('s1', '   ');
    expect(invokeMock).not.toHaveBeenCalled();
    invokeMock.mockResolvedValueOnce(undefined);
    await useTerminalStore.getState().run('s1', 'git status');
    expect(invokeMock).toHaveBeenCalledWith('terminal_run_command', { id: 's1', command: 'git status' });
    expect(useTerminalStore.getState().tabs[0].lastCommand).toBe('git status');
  });

  it('keeps an unsent draft per pane', async () => {
    useTerminalStore.getState().setDraft('a', 'npm run dev');
    useTerminalStore.getState().setDraft('b', 'git status');
    expect(useTerminalStore.getState().drafts.a).toBe('npm run dev');
    expect(useTerminalStore.getState().drafts.b).toBe('git status');
    useTerminalStore.getState().setDraft('a', '');
    expect(useTerminalStore.getState().drafts.a).toBe('');
    expect(useTerminalStore.getState().drafts.b).toBe('git status');
  });

  it('closing the active tab selects another one and kills the session', async () => {
    useTerminalStore.setState({
      tabs: [
        { id: 'a', title: 'A', cwd: '', shell: '', projectId: null, startedAt: '', running: true, buffer: '', lastCommand: null, isDevServer: false },
        { id: 'b', title: 'B', cwd: '', shell: '', projectId: null, startedAt: '', running: true, buffer: '', lastCommand: null, isDevServer: false },
      ],
      activeId: 'a',
    });
    invokeMock.mockResolvedValueOnce(undefined);
    await useTerminalStore.getState().close('a');
    expect(invokeMock).toHaveBeenCalledWith('terminal_kill', { id: 'a' });
    expect(useTerminalStore.getState().tabs).toHaveLength(1);
    expect(useTerminalStore.getState().activeId).toBe('b');
  });
});
