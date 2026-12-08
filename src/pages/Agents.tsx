import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp, Bot, Copy, MessageSquarePlus, Pencil, RefreshCw, Settings2, Sparkles, Square,
  Terminal, Trash2, Wrench,
} from 'lucide-react';
import { api, ApiError, type AgentStepSummary } from '../lib/api';
import { relativeTime } from '../lib/format';
import { useAiStore } from '../stores/ai';
import { useAppStore } from '../stores/app';
import { MarkdownView } from '../components/MarkdownView';
import { ProjectSelect } from '../components/ProjectSelect';
import { Badge, EmptyState, InlineError, PageHeader, Spinner } from '../components/ui';

function errorText(error: unknown): string {
  return error instanceof ApiError ? error.message : error instanceof Error ? error.message : 'AI request failed';
}

function parseToolMessage(content: string): AgentStepSummary | null {
  try {
    const value = JSON.parse(content) as Partial<AgentStepSummary>;
    if (typeof value.tool === 'string' && typeof value.output === 'string') {
      return { tool: value.tool, target: value.target ?? '', ok: Boolean(value.ok), output: value.output };
    }
  } catch {
    // Older messages are plain text.
  }
  return null;
}

function ToolStepRow({ summary }: { summary: AgentStepSummary }) {
  return (
    <div className="flex items-start gap-2 rounded-lg border border-line bg-bg-subtle px-2.5 py-1.5">
      <span className={`mt-px font-mono text-[10px] ${summary.ok ? 'text-success' : 'text-danger'}`}>{summary.ok ? '✓' : '✕'}</span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-1.5">
          <span className="text-[10px] font-medium text-ink-muted">{summary.tool}</span>
          <span className="truncate font-mono text-[9px] text-ink-faint">{summary.target}</span>
        </div>
        <div className="mt-0.5 line-clamp-2 whitespace-pre-wrap text-[9px] leading-relaxed text-ink-faint">{summary.output}</div>
      </div>
    </div>
  );
}

export function AgentsPage() {
  const navigate = useAppStore((s) => s.navigate);
  const projects = useAppStore((s) => s.projects);
  const projectId = useAppStore((s) => s.projectId);
  const setProjectId = useAppStore((s) => s.setProjectId);
  const notify = useAppStore((s) => s.notify);
  const confirm = useAppStore((s) => s.requestConfirm);
  const providers = useAiStore((s) => s.providers);
  const models = useAiStore((s) => s.models);
  const conversations = useAiStore((s) => s.conversations);
  const activeConversationId = useAiStore((s) => s.activeConversationId);
  const messages = useAiStore((s) => s.messages);
  const streaming = useAiStore((s) => s.streaming);
  const streamText = useAiStore((s) => s.streamText);
  const agentSteps = useAiStore((s) => s.agentSteps);
  const error = useAiStore((s) => s.error);
  const init = useAiStore((s) => s.init);
  const loadModels = useAiStore((s) => s.loadModels);
  const startNew = useAiStore((s) => s.startNew);
  const selectConversation = useAiStore((s) => s.selectConversation);
  const send = useAiStore((s) => s.send);
  const cancel = useAiStore((s) => s.cancel);
  const clearError = useAiStore((s) => s.clearError);
  const [providerId, setProviderId] = useState('');
  const [model, setModel] = useState('');
  const [text, setText] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [agentMode, setAgentMode] = useState(() => localStorage.getItem('tagos.agent.mode') !== 'false');
  const [allowWrite, setAllowWrite] = useState(() => localStorage.getItem('tagos.agent.write') === 'true');
  const [allowShell, setAllowShell] = useState(() => localStorage.getItem('tagos.agent.shell') === 'true');
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => { void init(); }, [init]);
  useEffect(() => { localStorage.setItem('tagos.agent.mode', String(agentMode)); }, [agentMode]);
  useEffect(() => { localStorage.setItem('tagos.agent.write', String(allowWrite)); }, [allowWrite]);
  useEffect(() => { localStorage.setItem('tagos.agent.shell', String(allowShell)); }, [allowShell]);

  useEffect(() => {
    if (providers.length === 0) { setProviderId(''); return; }
    if (!providers.some((p) => p.id === providerId)) {
      const preferred = providers.find((p) => p.enabled) ?? providers[0];
      setProviderId(preferred.id);
      setModel(preferred.defaultModel ?? '');
    }
  }, [providers, providerId]);

  useEffect(() => {
    // Remember the last conversation's endpoint when it is reopened.
    const found = conversations.find((item) => item.id === activeConversationId);
    if (!found) return;
    if (found.providerId && providers.some((p) => p.id === found.providerId) && found.providerId !== providerId) {
      setProviderId(found.providerId);
    }
    if (found.model) setModel(found.model);
  }, [activeConversationId]);

  useEffect(() => {
    if (providerId) void loadModels(providerId);
  }, [providerId, loadModels]);

  useEffect(() => {
    const element = scrollRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [messages, streamText, streaming]);

  const provider = providers.find((p) => p.id === providerId) ?? null;
  const project = projects.find((p) => p.id === projectId) ?? null;
  const toolsEnabled = agentMode && Boolean(project);
  const modelOptions = providerId ? models[providerId] ?? [] : [];
  const conversation = conversations.find((c) => c.id === activeConversationId) ?? null;
  const canSend = Boolean(providerId && model.trim() && text.trim() && !streaming);

  const refreshModels = async () => {
    if (!providerId) return;
    setRefreshing(true);
    try {
      const result = await api.refreshModels(providerId);
      await loadModels(providerId);
      notify('success', `${result.length} model${result.length === 1 ? '' : 's'} discovered`);
      if (!model && result[0]) setModel(result[0].name || result[0].id);
    } catch (err) { notify('error', errorText(err)); }
    finally { setRefreshing(false); }
  };

  const submit = async () => {
    if (!canSend) return;
    const value = text.trim();
    setText('');
    try {
      await send({
        providerId, model: model.trim(), projectId: projectId ?? null, text: value,
        agentMode: toolsEnabled, allowWrite, allowShell,
      });
    } catch {
      setText(value);
    }
  };

  const openConversation = async (id: string) => {
    await selectConversation(id);
  };

  const deleteConversation = (id: string, title: string) => confirm({
    title: 'Delete conversation?',
    message: `“${title}” and its messages will be permanently deleted from local storage.`,
    confirmLabel: 'Delete conversation', danger: true,
    action: async () => {
      await api.deleteConversation(id, true);
      if (activeConversationId === id) startNew();
      await useAiStore.getState().loadConversations();
      notify('success', 'Conversation deleted');
    },
  });

  const suggestions = useMemo(() => [
    projectId ? 'Explain the architecture of this project and its main entry points.' : 'Help me design a local-first developer workflow.',
    projectId ? 'Review the testing setup and propose the most valuable missing tests.' : 'What should I verify before shipping a Windows desktop app?',
    'Draft a concise implementation plan for the next feature, including risks and verification steps.',
  ], [projectId]);

  return (
    <div className="flex h-[calc(100vh-58px)] flex-col px-5 py-4 lg:px-7">
      <div className="flex shrink-0 flex-wrap items-start justify-between gap-3 pb-3">
        <PageHeader eyebrow="Local AI control" title="AI Agents" description="Bring your own Ollama or OpenAI-compatible endpoint. Requests stream directly from Rust; keys never reach this screen." />
        <div className="flex items-center gap-2 pt-1">
          <button className="btn" onClick={() => navigate('settings')}><Settings2 size={13} /> Providers</button>
          <button className="btn btn-primary" onClick={() => startNew()} disabled={streaming}><MessageSquarePlus size={13} /> New conversation</button>
        </div>
      </div>

      {error && <div className="mb-2 shrink-0"><InlineError message={error} onRetry={clearError} /></div>}

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-[230px_minmax(0,1fr)]">
        <aside className="hidden min-h-0 flex-col overflow-hidden rounded-xl border border-line bg-surface lg:flex">
          <div className="flex items-center justify-between border-b border-line px-3 py-2.5"><h2 className="text-[11px] font-semibold">Conversations</h2><span className="text-[9px] text-ink-faint">{conversations.length}</span></div>
          <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
            {conversations.length === 0 ? (
              <div className="px-2 py-6 text-center text-[10px] text-ink-faint">No conversations yet.</div>
            ) : conversations.map((item) => (
              <div key={item.id} className={`group mb-0.5 flex items-start gap-1 rounded-lg ${item.id === activeConversationId ? 'bg-surface-raised' : 'hover:bg-surface-hover/60'}`}>
                <button className="min-w-0 flex-1 px-2 py-2 text-left" onClick={() => void openConversation(item.id)} disabled={streaming}>
                  <div className="truncate text-[10px] text-ink">{item.title}</div>
                  <div className="mt-0.5 flex items-center gap-2 text-[9px] text-ink-faint"><span>{item.messageCount} msg</span><span>·</span><span>{relativeTime(item.updatedAt)}</span></div>
                  {item.projectName && <div className="mt-0.5 truncate text-[9px] text-accent/80">{item.projectName}</div>}
                </button>
                <button className="p-1.5 text-ink-faint opacity-0 hover:text-danger group-hover:opacity-100" onClick={() => deleteConversation(item.id, item.title)} title="Delete conversation"><Trash2 size={10} /></button>
              </div>
            ))}
          </div>
          <div className="border-t border-line p-2 text-[9px] leading-relaxed text-ink-faint">
            {providers.length === 0 ? 'No providers configured.' : `${providers.filter((p) => p.enabled).length} enabled provider${providers.filter((p) => p.enabled).length === 1 ? '' : 's'}`}
          </div>
        </aside>

        <section className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-line bg-surface">
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line px-3 py-2">
            <select className="input h-7 w-auto min-w-[110px] text-[10px]" value={providerId} onChange={(e) => { const next = providers.find((item) => item.id === e.target.value); setProviderId(e.target.value); setModel(next?.defaultModel ?? ''); }} disabled={streaming}>
              <option value="">Provider…</option>
              {providers.map((item) => <option key={item.id} value={item.id}>{item.name}{item.enabled ? '' : ' (off)'}</option>)}
            </select>
            <input
              className="input h-7 w-[180px] text-[10px]"
              list="ai-model-options"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder="Model id"
              disabled={!providerId || streaming}
              spellCheck={false}
            />
            <datalist id="ai-model-options">{modelOptions.map((item) => <option key={item.id} value={item.name || item.id} />)}</datalist>
            <button className="icon-btn h-7 w-7" onClick={() => void refreshModels()} disabled={!providerId || refreshing || streaming} title="Discover models">{refreshing ? <Spinner /> : <RefreshCw size={11} />}</button>
            <div className="ml-auto flex items-center gap-2">
              <ProjectSelect projects={projects} value={projectId} onChange={setProjectId} allowNone />
              {provider && <Badge tone={provider.hasKey || provider.kind === 'ollama' ? 'success' : 'warn'} dot>{provider.kind === 'ollama' ? 'local' : provider.hasKey ? 'key set' : 'no key'}</Badge>}
              {conversation && <span className="hidden max-w-[160px] truncate text-[9px] text-ink-faint md:inline">{conversation.title}</span>}
            </div>
          </div>

          {providers.length === 0 ? (
            <div className="flex flex-1 items-center justify-center p-5">
              <EmptyState
                icon={Bot}
                title="Connect an AI provider"
                description="Add Ollama on localhost or any OpenAI-compatible endpoint. Models are never downloaded or loaded automatically."
                action={<button className="btn btn-primary" onClick={() => navigate('settings')}><Settings2 size={13} /> Configure providers</button>}
              />
            </div>
          ) : (
            <>
              <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
                {messages.length === 0 && !streaming ? (
                  <div className="mx-auto flex max-w-[560px] flex-col items-center py-10 text-center">
                    <div className="grid h-11 w-11 place-items-center rounded-xl border border-accent/25 bg-accent/5 text-accent"><Sparkles size={19} /></div>
                    <h2 className="mt-3 text-sm font-semibold">A focused local copilot</h2>
                    <p className="mt-1 max-w-[420px] text-[11px] leading-relaxed text-ink-muted">Ask about your code, plan a change or reason through a bug. Conversations are stored in SQLite on this machine.</p>
                    <div className="mt-4 grid w-full gap-1.5">
                      {suggestions.map((suggestion) => (
                        <button key={suggestion} className="rounded-lg border border-line bg-bg-subtle px-3 py-2 text-left text-[10px] leading-relaxed text-ink-muted transition-colors hover:border-line-strong hover:text-ink" onClick={() => setText(suggestion)}>{suggestion}</button>
                      ))}
                    </div>
                    {!model && <p className="mt-3 text-[9px] text-warn">Choose a model above to start.</p>}
                  </div>
                ) : (
                  <div className="mx-auto max-w-[760px] space-y-4">
                    {messages.map((message) => {
                      if (message.role === 'tool') {
                        const summary = parseToolMessage(message.content);
                        return (
                          <div key={message.id} className="mx-auto max-w-[700px]">
                            {summary ? <ToolStepRow summary={summary} /> : <p className="whitespace-pre-wrap font-mono text-[9px] text-ink-faint">{message.content}</p>}
                          </div>
                        );
                      }
                      return (
                      <div key={message.id} className={`flex gap-2.5 ${message.role === 'user' ? 'justify-end' : ''}`}>
                        {message.role !== 'user' && <div className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-md border border-accent/20 bg-accent/5 text-accent"><Sparkles size={12} /></div>}
                        <div className={`min-w-0 max-w-[86%] ${message.role === 'user' ? 'rounded-xl rounded-br-sm border border-line bg-surface-raised px-3 py-2' : ''}`}>
                          {message.role === 'user' ? (
                            <p className="whitespace-pre-wrap text-[11px] leading-relaxed text-ink">{message.content}</p>
                          ) : (
                            <div className="group relative">
                              <MarkdownView content={message.content} />
                              <button className="mt-1 flex items-center gap-1 text-[9px] text-ink-faint opacity-0 hover:text-ink group-hover:opacity-100" onClick={() => void navigator.clipboard.writeText(message.content).then(() => notify('success', 'Copied'))}><Copy size={9} /> Copy</button>
                            </div>
                          )}
                          <div className={`mt-1 text-[9px] text-ink-faint ${message.role === 'user' ? 'text-right' : ''}`}>{relativeTime(message.createdAt)}</div>
                        </div>
                      </div>
                      );
                    })}
                    {streaming && agentSteps.length > 0 && (
                      <div className="mx-auto max-w-[700px] space-y-1">
                        {agentSteps.map((step) => (
                          <div key={step.step} className="flex items-center gap-2 rounded-lg border border-line bg-bg-subtle px-2.5 py-1.5 font-mono text-[9px]">
                            <span className={step.status === 'error' ? 'text-danger' : step.status === 'running' ? 'text-accent animate-pulse-soft' : 'text-success'}>
                              {step.status === 'running' ? '…' : step.status === 'ok' ? '✓' : '✕'}
                            </span>
                            <span className="text-ink-muted">{step.tool}</span>
                            <span className="min-w-0 flex-1 truncate text-ink-faint">{step.target}</span>
                            {step.detail && <span className="hidden max-w-[45%] truncate text-ink-faint lg:inline">{step.detail}</span>}
                          </div>
                        ))}
                      </div>
                    )}
                    {streaming && (
                      <div className="flex gap-2.5">
                        <div className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-md border border-accent/20 bg-accent/5 text-accent"><Sparkles size={12} className="animate-pulse-soft" /></div>
                        <div className="min-w-0 max-w-[86%]">
                          {streamText ? <MarkdownView content={streamText} /> : <div className="flex items-center gap-2 text-[10px] text-ink-faint"><Spinner /> Waiting for the first token…</div>}
                          <div className="mt-1 h-px w-5 bg-accent/70 animate-pulse-soft" />
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="shrink-0 border-t border-line p-3">
                <div className="mx-auto max-w-[760px]">
                  <div className="mb-2 flex flex-wrap items-center gap-1.5">
                    <button
                      className={`flex items-center gap-1 rounded-md border px-2 py-1 text-[9px] transition-colors disabled:opacity-40 ${toolsEnabled ? 'border-accent/40 bg-accent/10 text-accent' : 'border-line bg-bg-subtle text-ink-faint hover:text-ink'}`}
                      onClick={() => setAgentMode((value) => !value)}
                      disabled={streaming || !project}
                      title={project ? 'Let the model inspect and search this project with tools' : 'Select a project to enable agent tools'}
                    >
                      <Wrench size={10} /> Agent tools
                    </button>
                    <button
                      className={`flex items-center gap-1 rounded-md border px-2 py-1 text-[9px] transition-colors disabled:opacity-40 ${toolsEnabled && allowWrite ? 'border-warn/40 bg-warn/10 text-warn' : 'border-line bg-bg-subtle text-ink-faint hover:text-ink'}`}
                      onClick={() => setAllowWrite((value) => !value)}
                      disabled={!toolsEnabled || streaming}
                      title="Allow the agent to create or overwrite files in this project"
                    >
                      <Pencil size={10} /> Allow edits
                    </button>
                    <button
                      className={`flex items-center gap-1 rounded-md border px-2 py-1 text-[9px] transition-colors disabled:opacity-40 ${toolsEnabled && allowShell ? 'border-danger/40 bg-danger/10 text-danger' : 'border-line bg-bg-subtle text-ink-faint hover:text-ink'}`}
                      onClick={() => setAllowShell((value) => !value)}
                      disabled={!toolsEnabled || streaming}
                      title="Allow the agent to run PowerShell commands in this project"
                    >
                      <Terminal size={10} /> Allow commands
                    </button>
                    <span className="ml-auto hidden max-w-[46%] truncate font-mono text-[9px] text-ink-faint sm:inline">{project?.path ?? 'No project selected'}</span>
                  </div>
                  {provider && !provider.hasKey && provider.kind !== 'ollama' && <div className="mb-2 rounded-md border border-warn/25 bg-warn/5 px-2 py-1 text-[9px] text-warn">This provider has no stored key. Add one in Settings.</div>}
                  <div className="rounded-xl border border-line bg-bg-subtle p-2 focus-within:border-line-strong">
                    <textarea
                      className="min-h-[58px] w-full resize-none bg-transparent px-1 py-0.5 text-[11px] leading-relaxed text-ink outline-none placeholder:text-ink-faint"
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void submit(); } }}
                      placeholder={provider ? 'Ask about your project… (Enter to send, Shift+Enter for a new line)' : 'Select a provider to begin' }
                      disabled={streaming || providers.length === 0}
                    />
                    <div className="flex items-center justify-between gap-2 px-1">
                      <span className="text-[9px] text-ink-faint">{toolsEnabled ? `Agent · ${project?.name ?? 'project'}` : projectId ? 'Project context attached' : 'No project context'}{model ? ` · ${model}` : ''}</span>
                      {streaming ? (
                        <button className="btn btn-sm btn-danger" onClick={() => void cancel()}><Square size={10} /> Stop</button>
                      ) : (
                        <button className="btn btn-sm btn-primary" onClick={() => void submit()} disabled={!canSend}><ArrowUp size={12} /> Send</button>
                      )}
                    </div>
                  </div>
                  <p className="mt-1.5 text-center text-[9px] text-ink-faint">Requests go directly to your configured endpoint. TagOS does not proxy or train on your data.</p>
                </div>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
