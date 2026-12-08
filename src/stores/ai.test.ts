import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async () => () => {}),
}));

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (command: string, args?: Record<string, unknown>) => invokeMock(command, args),
}));

import { useAiStore } from './ai';

beforeEach(() => {
  invokeMock.mockReset();
  useAiStore.setState({
    providers: [], models: {}, conversations: [], activeConversationId: null, messages: [],
    streaming: false, streamText: '', requestId: null, error: null, initialized: true,
  });
});

describe('ai store', () => {
  it('sends a message with an optimistic user turn and stores the answer', async () => {
    const conversation = {
      id: 'c1', projectId: null, projectName: null, providerId: 'p1', title: 'Hello',
      model: 'llama3', createdAt: '', updatedAt: '', messageCount: 2,
    };
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'ai_chat') {
        return {
          conversation,
          userMessage: { id: 'm1', conversationId: 'c1', role: 'user', content: 'hello', createdAt: '' },
          assistantMessage: { id: 'm2', conversationId: 'c1', role: 'assistant', content: 'hi there', createdAt: '' },
          requestId: 'r1',
        };
      }
      if (command === 'conversation_messages') {
        return [
          { id: 'm1', conversationId: 'c1', role: 'user', content: 'hello', createdAt: '' },
          { id: 'm2', conversationId: 'c1', role: 'assistant', content: 'hi there', createdAt: '' },
        ];
      }
      if (command === 'list_conversations') return [conversation];
      return undefined;
    });

    const response = await useAiStore.getState().send({ providerId: 'p1', model: 'llama3', text: 'hello' });
    expect(response?.assistantMessage.content).toBe('hi there');
    expect(useAiStore.getState().activeConversationId).toBe('c1');
    expect(useAiStore.getState().messages).toHaveLength(2);
    expect(useAiStore.getState().streaming).toBe(false);
    expect(invokeMock).toHaveBeenCalledWith('ai_chat', expect.objectContaining({
      request: expect.objectContaining({ providerId: 'p1', model: 'llama3', message: 'hello' }),
    }));
  });

  it('forwards agent permissions only while agent mode is on', async () => {
    const conversation = {
      id: 'c2', projectId: 'p1', projectName: 'Demo', providerId: 'p1', title: 'Explore',
      model: 'm', createdAt: '', updatedAt: '', messageCount: 2,
    };
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'ai_chat') {
        return {
          conversation,
          userMessage: { id: 'm1', conversationId: 'c2', role: 'user', content: 'explore', createdAt: '' },
          assistantMessage: { id: 'm2', conversationId: 'c2', role: 'assistant', content: 'done', createdAt: '' },
          requestId: 'r2',
        };
      }
      if (command === 'conversation_messages') return [];
      if (command === 'list_conversations') return [];
      return undefined;
    });

    await useAiStore.getState().send({
      providerId: 'p1', model: 'm', text: 'explore', projectId: 'p1',
      agentMode: true, allowWrite: true, allowShell: false,
    });
    expect(invokeMock).toHaveBeenCalledWith('ai_chat', expect.objectContaining({
      request: expect.objectContaining({ agentMode: true, allowWrite: true, allowShell: false }),
    }));
    expect(useAiStore.getState().agentSteps).toEqual([]);

    invokeMock.mockClear();
    await useAiStore.getState().send({
      providerId: 'p1', model: 'm', text: 'explore', projectId: 'p1', allowWrite: true,
    });
    expect(invokeMock).toHaveBeenCalledWith('ai_chat', expect.objectContaining({
      request: expect.objectContaining({ agentMode: false, allowWrite: false, allowShell: false }),
    }));
  });

  it('clears the streaming state and surfaces the error when a request fails', async () => {
    invokeMock.mockRejectedValueOnce({ kind: 'validation', message: 'Provider is disabled' });
    await expect(useAiStore.getState().send({ providerId: 'p1', model: 'm', text: 'hi' })).rejects.toBeTruthy();
    const state = useAiStore.getState();
    expect(state.streaming).toBe(false);
    expect(state.error).toContain('Provider is disabled');
  });

  it('ignores empty messages', async () => {
    const result = await useAiStore.getState().send({ providerId: 'p1', model: 'm', text: '   ' });
    expect(result).toBeNull();
    expect(invokeMock).not.toHaveBeenCalled();
  });
});
