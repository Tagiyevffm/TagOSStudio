import { create } from 'zustand';
import { listen } from '@tauri-apps/api/event';
import {
  api, type AiAgentStepEvent, type AiChatResponse, type AiModel, type AiProvider,
  type AiStreamEvent, type ChatMessage, type Conversation,
} from '../lib/api';

interface AiState {
  providers: AiProvider[];
  models: Record<string, AiModel[]>;
  conversations: Conversation[];
  activeConversationId: string | null;
  messages: ChatMessage[];
  streaming: boolean;
  streamText: string;
  requestId: string | null;
  agentSteps: AiAgentStepEvent[];
  error: string | null;
  initialized: boolean;
  init: () => Promise<void>;
  loadProviders: () => Promise<void>;
  loadModels: (providerId: string) => Promise<void>;
  loadConversations: () => Promise<void>;
  startNew: () => void;
  selectConversation: (id: string) => Promise<void>;
  send: (input: {
    providerId: string; model: string; projectId?: string | null; text: string;
    agentMode?: boolean; allowWrite?: boolean; allowShell?: boolean;
  }) => Promise<AiChatResponse | null>;
  cancel: () => Promise<void>;
  clearError: () => void;
}

let aiListenersReady = false;

export const useAiStore = create<AiState>((set, get) => ({
  providers: [],
  models: {},
  conversations: [],
  activeConversationId: null,
  messages: [],
  streaming: false,
  streamText: '',
  requestId: null,
  agentSteps: [],
  error: null,
  initialized: false,

  init: async () => {
    if (get().initialized) return;
    set({ initialized: true });
    if (!aiListenersReady) {
      aiListenersReady = true;
      try {
        await listen<AiStreamEvent>('ai://stream', (event) => {
          const payload = event.payload;
          if (!get().streaming || payload.requestId !== get().requestId) return;
          if (payload.error) {
            set({ error: payload.error, streaming: false });
            return;
          }
          if (payload.delta) set((state) => ({ streamText: state.streamText + payload.delta }));
        });
        await listen<AiAgentStepEvent>('ai://agent', (event) => {
          const payload = event.payload;
          if (payload.requestId !== get().requestId) return;
          set((state) => {
            const next = state.agentSteps.filter((item) => item.step !== payload.step);
            next.push(payload);
            next.sort((a, b) => a.step - b.step);
            return { agentSteps: next };
          });
        });
      } catch {
        aiListenersReady = false;
      }
    }
    await Promise.all([get().loadProviders(), get().loadConversations()]);
  },

  loadProviders: async () => {
    try { set({ providers: await api.listProviders() }); }
    catch (error) { set({ error: error instanceof Error ? error.message : 'Could not load providers' }); }
  },

  loadModels: async (providerId) => {
    try {
      const models = await api.listModels(providerId);
      set((state) => ({ models: { ...state.models, [providerId]: models } }));
    } catch (error) {
      set({ error: error instanceof Error ? error.message : 'Could not load models' });
    }
  },

  loadConversations: async () => {
    try { set({ conversations: await api.listConversations() }); }
    catch (error) { set({ error: error instanceof Error ? error.message : 'Could not load conversations' }); }
  },

  startNew: () => set({ activeConversationId: null, messages: [], streamText: '', agentSteps: [], error: null }),

  selectConversation: async (id) => {
    if (get().streaming) return;
    set({ activeConversationId: id, messages: [], streamText: '', agentSteps: [], error: null });
    try {
      const messages = await api.conversationMessages(id);
      set({ messages });
    } catch (error) {
      set({ error: error instanceof Error ? error.message : 'Could not load messages' });
    }
  },

  send: async ({ providerId, model, projectId, text, agentMode, allowWrite, allowShell }) => {
    const message = text.trim();
    if (!message || get().streaming) return null;
    const requestId = crypto.randomUUID();
    const optimistic: ChatMessage = {
      id: `local-${requestId}`, conversationId: get().activeConversationId ?? '',
      role: 'user', content: message, createdAt: new Date().toISOString(),
    };
    set((state) => ({
      messages: [...state.messages, optimistic], streaming: true, streamText: '',
      requestId, agentSteps: [], error: null,
    }));
    try {
      const response = await api.aiChat({
        providerId, model, projectId: projectId ?? null,
        conversationId: get().activeConversationId, message, requestId,
        agentMode: Boolean(agentMode), allowWrite: Boolean(agentMode && allowWrite),
        allowShell: Boolean(agentMode && allowShell),
      });
      set({ activeConversationId: response.conversation.id, streaming: false, streamText: '', requestId: null });
      try {
        const messages = await api.conversationMessages(response.conversation.id);
        set({ messages });
      } catch {
        set((state) => ({ messages: [...state.messages, response.assistantMessage] }));
      }
      await get().loadConversations();
      return response;
    } catch (error) {
      const textError = error instanceof Error ? error.message : 'The AI request failed';
      set({ streaming: false, streamText: '', requestId: null, error: textError });
      throw error;
    }
  },

  cancel: async () => {
    const requestId = get().requestId;
    if (requestId) {
      try { await api.aiCancel(requestId); } catch { /* the stream may have ended */ }
    }
  },

  clearError: () => set({ error: null }),
}));
