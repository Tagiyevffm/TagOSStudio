import { invoke } from '@tauri-apps/api/core';

export class ApiError extends Error {
  kind: string;
  constructor(message: string, kind = 'error') {
    super(message);
    this.name = 'ApiError';
    this.kind = kind;
  }
}

function normalizeError(raw: unknown): ApiError {
  if (raw && typeof raw === 'object') {
    const value = raw as { message?: unknown; kind?: unknown };
    if (typeof value.message === 'string') {
      return new ApiError(value.message, typeof value.kind === 'string' ? value.kind : 'error');
    }
  }
  if (typeof raw === 'string') return new ApiError(raw);
  return new ApiError('The operation failed unexpectedly.');
}

export async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (raw) {
    throw normalizeError(raw);
  }
}

export interface ProjectScript { name: string; command: string }

export interface ProjectMetadata {
  language: string | null;
  framework: string | null;
  version: string | null;
  description: string | null;
  gitRemote: string | null;
  gitBranch: string | null;
  hasTests: boolean;
  buildCommand: string | null;
  testCommand: string | null;
  runCommand: string | null;
  scripts: ProjectScript[];
  markers: string[];
  updatedAt: string;
}

export interface Project {
  id: string;
  name: string;
  path: string;
  projectType: string;
  packageManager: string | null;
  isGitRepo: boolean;
  lastOpenedAt: string | null;
  createdAt: string;
  status: string;
  noteCount: number;
  metadata: ProjectMetadata;
}

export interface ScanCandidate {
  path: string;
  name: string;
  projectType: string;
  packageManager: string | null;
  isGitRepo: boolean;
  registered: boolean;
  markers: string[];
}

export interface ScanResult {
  candidates: ScanCandidate[];
  warnings: string[];
  roots: string[];
  scannedAt: string;
}

export interface ProjectCommand {
  id: string; projectId: string; label: string; command: string; cwd: string | null; createdAt: string;
}

export interface SavedCommand {
  id: string; projectId: string | null; label: string; command: string; cwd: string | null; createdAt: string;
}

export interface CommandHistoryEntry {
  id: string; projectId: string | null; projectName: string | null; sessionId: string | null;
  command: string; cwd: string; startedAt: string;
}

export interface Note {
  id: string; projectId: string; projectName: string; kind: string; title: string; content: string;
  createdAt: string; updatedAt: string;
}

export interface AiProvider {
  id: string; name: string; kind: string; baseUrl: string; defaultModel: string | null;
  enabled: boolean; hasKey: boolean; lastStatus: string | null; lastCheckedAt: string | null; createdAt: string;
}

export interface AiModel {
  id: string; providerId: string; name: string; sizeBytes: number | null; modifiedAt: string | null;
}

export interface Conversation {
  id: string; projectId: string | null; projectName: string | null; providerId: string | null;
  title: string; model: string | null; createdAt: string; updatedAt: string; messageCount: number;
}

export interface ChatMessage {
  id: string; conversationId: string; role: string; content: string; createdAt: string;
}

export interface TerminalInfo {
  id: string; projectId: string | null; cwd: string; shell: string; title: string; running: boolean;
  startedAt: string; lastCommand: string | null; isDevServer: boolean;
}

export interface TerminalStartResult {
  id: string; cwd: string; shell: string; title: string; startedAt: string;
}

export interface GitFileChange { path: string; status: string; staged: boolean }
export interface GitCommit { hash: string; shortHash: string; author: string; date: string; subject: string }

export interface GitStatus {
  isRepo: boolean; branch: string | null; upstream: string | null; ahead: number; behind: number;
  files: GitFileChange[]; clean: boolean; remoteUrl: string | null; commits: GitCommit[];
  tags: string[]; error: string | null;
}

export interface ReleaseRecord {
  id: string; projectId: string; version: string; title: string; notes: string;
  checklist: string[]; status: string; createdAt: string;
}

export interface PlanStep {
  id: string; title: string; kind: string; command: string | null; cwd: string; rationale: string;
  risk: string; timeoutSecs: number; optional: boolean; correction: boolean;
}

export interface DevelopmentTask {
  id: string; projectId: string; projectName: string; title: string; taskType: string; status: string;
  plan: PlanStep[]; report: string | null; createdAt: string; startedAt: string | null; finishedAt: string | null;
}

export interface TaskLogEntry { id: number; level: string; message: string; createdAt: string }

export interface DiskInfo {
  name: string; mountPoint: string; totalBytes: number; availableBytes: number; removable: boolean;
}

export interface SystemSnapshot {
  cpuUsage: number; cpuCores: number; cpuName: string; totalMemory: number; usedMemory: number;
  totalSwap: number; usedSwap: number; disks: DiskInfo[]; uptimeSecs: number;
  networkRxBps: number; networkTxBps: number; processCount: number;
  hostName: string; osName: string; osVersion: string; sampledAt: string;
}

export interface ProcessInfo {
  pid: number; name: string; cpuUsage: number; memoryBytes: number; status: string;
  exe: string | null; command: string | null; startTime: number; parent: number | null; protected: boolean;
}

export interface RecentActivity {
  kind: string; title: string; detail: string | null; at: string; projectId: string | null;
}

export interface DashboardSummary {
  totalProjects: number; activeProjects: number; gitProjects: number; connectedProviders: number;
  totalProviders: number; configuredModels: number; notesCount: number; conversationsCount: number;
  releasesCount: number; tasksRunning: number; recentActivity: RecentActivity[];
  recentCommands: CommandHistoryEntry[]; savedCommands: SavedCommand[];
}

export interface AppInfo {
  name: string; version: string; tauriVersion: string; os: string; dataDir: string;
  databasePath: string; logFile: string;
}

export interface StorageInfo {
  dataDir: string; databasePath: string; logsDir: string; freeBytes: number; totalBytes: number;
}

export interface LogsResult { path: string; lines: string[] }
export interface BackupResult { path: string; bytes: number }

export interface ProviderInput {
  name: string; kind: string; baseUrl: string; defaultModel?: string | null;
  enabled: boolean; apiKey?: string | null; clearKey: boolean;
}

export interface ProviderTestResult { message: string; models: string[] }
export interface GithubTokenStatus { configured: boolean }

export interface AiChatRequest {
  providerId: string; model?: string | null; projectId?: string | null;
  conversationId?: string | null; message: string; requestId?: string | null;
  agentMode?: boolean; allowWrite?: boolean; allowShell?: boolean;
}

export interface AiAgentStepEvent {
  requestId: string; step: number; tool: string; target: string;
  status: 'running' | 'ok' | 'error'; detail: string;
}

export interface AgentStepSummary {
  tool: string; target: string; ok: boolean; output: string;
}

export interface AiChatResponse {
  conversation: Conversation; userMessage: ChatMessage; assistantMessage: ChatMessage; requestId: string;
}

export const api = {
  appInfo: () => call<AppInfo>('app_info'),
  storageInfo: () => call<StorageInfo>('storage_info'),
  getSettings: () => call<Record<string, unknown>>('get_settings'),
  setSettings: (values: Record<string, unknown>) => call<void>('set_settings', { values }),
  getLogs: (lines = 300) => call<LogsResult>('get_logs', { lines }),
  createBackup: (destination?: string) => call<BackupResult>('create_backup', { destination: destination ?? null }),
  restoreBackup: (source: string, confirmed: boolean) => call<string>('restore_backup', { source, confirmed }),
  relocateStorage: (newDirectory: string, confirmed: boolean) => call<string>('relocate_storage', { newDirectory, confirmed }),
  systemSnapshot: () => call<SystemSnapshot>('system_snapshot'),
  listProcesses: () => call<ProcessInfo[]>('list_processes'),
  killProcess: (pid: number, confirmed: boolean) => call<string>('kill_process', { pid, confirmed }),
  openDataDir: () => call<void>('open_data_dir'),

  listProjects: () => call<Project[]>('list_projects'),
  getProject: (id: string) => call<Project>('get_project', { id }),
  addProject: (path: string) => call<Project>('add_project', { path }),
  refreshProject: (id: string) => call<Project>('refresh_project', { id }),
  removeProject: (id: string, confirmed: boolean) => call<string>('remove_project', { id, confirmed }),
  setProjectStatus: (id: string, status: string) => call<void>('set_project_status', { id, status }),
  scanProjects: () => call<ScanResult>('scan_projects'),
  setScanDirectories: (directories: string[]) => call<void>('set_scan_directories', { directories }),
  getDashboard: () => call<DashboardSummary>('get_dashboard'),
  listProjectCommands: (projectId: string) => call<ProjectCommand[]>('list_project_commands', { projectId }),
  addProjectCommand: (projectId: string, label: string, command: string, cwd?: string | null) =>
    call<ProjectCommand>('add_project_command', { projectId, label, command, cwd: cwd ?? null }),
  deleteProjectCommand: (id: string, confirmed: boolean) => call<void>('delete_project_command', { id, confirmed }),
  commandHistory: (projectId?: string, limit = 100) => call<CommandHistoryEntry[]>('command_history', { projectId: projectId ?? null, limit }),
  listSavedCommands: (projectId?: string, limit = 100) => call<SavedCommand[]>('list_saved_commands', { projectId: projectId ?? null, limit }),
  addSavedCommand: (label: string, command: string, projectId?: string | null, cwd?: string | null) =>
    call<SavedCommand>('add_saved_command', { projectId: projectId ?? null, label, command, cwd: cwd ?? null }),
  deleteSavedCommand: (id: string, confirmed: boolean) => call<void>('delete_saved_command', { id, confirmed }),
  gitStatus: (projectId: string) => call<GitStatus>('git_status', { projectId }),
  gitDiff: (projectId: string, staged: boolean) => call<string>('git_diff', { projectId, staged }),
  gitSuggestCommit: (projectId: string) => call<string>('git_suggest_commit', { projectId }),
  gitCommit: (projectId: string, files: string[], message: string, confirmed: boolean) =>
    call<string>('git_commit', { projectId, files, message, confirmed }),
  gitPush: (projectId: string, remote: string | null, confirmed: boolean) =>
    call<string>('git_push', { projectId, remote, confirmed }),
  gitReleaseNotes: (projectId: string, version: string) => call<string>('git_release_notes', { projectId, version }),
  listNotes: (projectId?: string, kind?: string, query?: string) =>
    call<Note[]>('list_notes', { projectId: projectId ?? null, kind: kind ?? null, query: query ?? null }),
  createNote: (projectId: string, kind: string, title: string, content: string) =>
    call<Note>('create_note', { projectId, kind, title, content }),
  updateNote: (id: string, kind: string, title: string, content: string) =>
    call<Note>('update_note', { id, kind, title, content }),
  deleteNote: (id: string, confirmed: boolean) => call<void>('delete_note', { id, confirmed }),
  noteCounts: () => call<Array<[string, number]>>('note_counts'),

  startTerminal: (projectId?: string | null, cwd?: string | null, shell?: string | null, title?: string | null) =>
    call<TerminalStartResult>('start_terminal', { projectId: projectId ?? null, cwd: cwd ?? null, shell: shell ?? null, title: title ?? null }),
  terminalWrite: (id: string, data: string) => call<void>('terminal_write', { id, data }),
  terminalRunCommand: (id: string, command: string) => call<void>('terminal_run_command', { id, command }),
  terminalResize: (id: string, rows: number, cols: number) => call<void>('terminal_resize', { id, rows, cols }),
  terminalKill: (id: string) => call<void>('terminal_kill', { id }),
  listTerminals: () => call<TerminalInfo[]>('list_terminals'),
  terminalBuffer: (id: string, limit?: number) => call<string>('terminal_buffer', { id, limit: limit ?? null }),

  listProviders: () => call<AiProvider[]>('list_providers'),
  createProvider: (input: ProviderInput) => call<AiProvider>('create_provider', { input }),
  updateProvider: (id: string, input: ProviderInput) => call<AiProvider>('update_provider', { id, input }),
  deleteProvider: (id: string, confirmed: boolean) => call<void>('delete_provider', { id, confirmed }),
  testProvider: (id: string) => call<ProviderTestResult>('test_provider', { id }),
  refreshModels: (providerId: string) => call<AiModel[]>('refresh_models', { providerId }),
  listModels: (providerId: string) => call<AiModel[]>('list_models', { providerId }),
  listConversations: (projectId?: string) => call<Conversation[]>('list_conversations', { projectId: projectId ?? null }),
  conversationMessages: (id: string, limit = 200) => call<ChatMessage[]>('conversation_messages', { id, limit }),
  renameConversation: (id: string, title: string) => call<void>('rename_conversation', { id, title }),
  deleteConversation: (id: string, confirmed: boolean) => call<void>('delete_conversation', { id, confirmed }),
  aiChat: (request: AiChatRequest) => call<AiChatResponse>('ai_chat', { request }),
  aiCancel: (requestId: string) => call<boolean>('ai_cancel', { requestId }),
  setGithubToken: (token: string) => call<GithubTokenStatus>('set_github_token', { token }),
  clearGithubToken: (confirmed: boolean) => call<GithubTokenStatus>('clear_github_token', { confirmed }),
  githubTokenStatus: () => call<GithubTokenStatus>('github_token_status'),

  listReleases: (projectId: string) => call<ReleaseRecord[]>('list_releases', { projectId }),
  createRelease: (projectId: string, version: string, title: string, notes: string, checklist: string[], status?: string) =>
    call<ReleaseRecord>('create_release', { projectId, version, title, notes, checklist, status: status ?? null }),
  updateReleaseStatus: (id: string, status: string) => call<void>('update_release_status', { id, status }),
  deleteRelease: (id: string, confirmed: boolean) => call<void>('delete_release', { id, confirmed }),
  createGithubDraftRelease: (projectId: string, releaseId: string, tag: string, confirmed: boolean) =>
    call<Record<string, unknown>>('create_github_draft_release', { projectId, releaseId, tag, confirmed }),

  createAutopilotPlan: (projectId: string, taskType: string, customCommand?: string | null, timeoutSecs?: number | null) =>
    call<DevelopmentTask>('create_autopilot_plan', { projectId, taskType, customCommand: customCommand ?? null, timeoutSecs: timeoutSecs ?? null }),
  approveAutopilotTask: (taskId: string, confirmed: boolean) => call<void>('approve_autopilot_task', { taskId, confirmed }),
  cancelAutopilotTask: (taskId: string) => call<void>('cancel_autopilot_task', { taskId }),
  listAutopilotTasks: (projectId?: string, limit = 50) => call<DevelopmentTask[]>('list_autopilot_tasks', { projectId: projectId ?? null, limit }),
  getAutopilotTask: (id: string) => call<DevelopmentTask>('get_autopilot_task', { id }),
  autopilotLogs: (taskId: string, limit = 500) => call<TaskLogEntry[]>('autopilot_logs', { taskId, limit }),
  deleteAutopilotTask: (id: string, confirmed: boolean) => call<void>('delete_autopilot_task', { id, confirmed }),
};

export interface AiStreamEvent { requestId: string; delta: string; done: boolean; error: string | null }
export interface TerminalOutputEvent { sessionId: string; data: string }
export interface TerminalExitEvent { sessionId: string }
export interface AutopilotEvent { taskId: string; status: string; level: string; message: string; at: string }
