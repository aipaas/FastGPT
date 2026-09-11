import { describe, it, expect, beforeEach, vi } from 'vitest';
import { useChatStore, createCustomStorage } from '@/web/core/chat/context/useChatStore';
import { ChatSourceEnum } from '@fastgpt/global/core/chat/constants';
import { ChatSidebarPaneEnum } from '@/pageComponents/chat/constants';

// Mock getNanoid to return predictable values
vi.mock('@fastgpt/global/common/string/tools', () => ({
  getNanoid: () => 'test-generated-id'
}));

// Mock sessionStorage and localStorage
const mockStorage = {
  clear: vi.fn(),
  getItem: vi.fn(),
  setItem: vi.fn(),
  removeItem: vi.fn()
};

vi.stubGlobal('sessionStorage', mockStorage);
vi.stubGlobal('localStorage', mockStorage);

/** 模拟新 tab：只清空 tab 级状态（sessionStorage），全局持久化状态（lastChatIdMap 等）保留 */
const resetTabState = () => {
  useChatStore.setState({ source: undefined, chatId: '', chatScopeKey: '' });
};

describe('useChatStore', () => {
  beforeEach(() => {
    mockStorage.clear.mockClear();
    mockStorage.getItem.mockClear();
    mockStorage.setItem.mockClear();
    mockStorage.removeItem.mockClear();

    // Reset the store
    useChatStore.setState({
      source: undefined,
      appId: '',
      lastChatAppId: '',
      chatScopeKey: '',
      lastChatIdMap: {},
      chatId: '',
      lastPane: undefined,
      outLinkAuthData: {}
    });
  });

  it('should set and get source', () => {
    const store = useChatStore.getState();
    store.setSource(ChatSourceEnum.share);
    expect(useChatStore.getState().source).toBe(ChatSourceEnum.share);
  });

  it('should set and get appId', () => {
    const store = useChatStore.getState();
    store.setAppId('test-app-id');
    const newState = useChatStore.getState();
    expect(newState.appId).toBe('test-app-id');
    expect(newState.lastChatAppId).toBe('test-app-id');
  });

  it('should set and get chatId', () => {
    const store = useChatStore.getState();
    store.setSource(ChatSourceEnum.share);
    store.setChatId('test-chat-id');
    const newState = useChatStore.getState();
    expect(newState.chatId).toBe('test-chat-id');
    expect(newState.lastChatIdMap[ChatSourceEnum.share]).toBe('test-chat-id');
  });

  it('should set and get lastPane', () => {
    const store = useChatStore.getState();
    store.setLastPane(ChatSidebarPaneEnum.HOME);
    expect(useChatStore.getState().lastPane).toBe(ChatSidebarPaneEnum.HOME);
  });

  it('should set and get outLinkAuthData', () => {
    const store = useChatStore.getState();
    const authData = { appId: 'test-app', apiKey: 'test-key' };
    store.setOutLinkAuthData(authData as any);
    expect(useChatStore.getState().outLinkAuthData).toEqual(authData);
  });

  it('should restore last chat when setting same source', () => {
    const store = useChatStore.getState();
    const source = ChatSourceEnum.share;

    useChatStore.setState({
      lastChatIdMap: { [source]: 'test' },
      source: undefined,
      chatId: '',
      lastChatAppId: 'test-app'
    });
    store.setSource(source);
    expect(useChatStore.getState().chatId).toBe('test');
  });

  it('should not restore last chat if the scope is not the requested one', () => {
    const store = useChatStore.getState();
    useChatStore.setState({
      lastChatIdMap: { [ChatSourceEnum.api]: 'test-generated-id' },
      source: undefined,
      chatId: '',
      chatScopeKey: '',
      lastChatAppId: 'test-app'
    });
    store.setSource(ChatSourceEnum.share);
    // Should generate a new chatId, which is 'test-generated-id' due to our mock
    expect(useChatStore.getState().chatId).toBe('test-generated-id');
  });

  it('should generate new chatId when setting different source', () => {
    const store = useChatStore.getState();

    store.setSource(ChatSourceEnum.share);
    store.setChatId('old-chat-id');

    const oldChatId = store.chatId;

    store.setSource(ChatSourceEnum.api);
    const newState = useChatStore.getState();
    expect(newState.chatId).toBe('test-generated-id');
    expect(newState.chatId).not.toBe(oldChatId);
  });

  it('should not set appId if empty string provided', () => {
    const store = useChatStore.getState();
    const initialState = useChatStore.getState();
    store.setAppId('');
    expect(useChatStore.getState()).toEqual(initialState);
  });

  it('should set lastChatAppId', () => {
    const store = useChatStore.getState();
    store.setLastChatAppId('my-last-app');
    expect(useChatStore.getState().lastChatAppId).toBe('my-last-app');
  });

  it('should setChatId with undefined to generate a new id', () => {
    const store = useChatStore.getState();
    store.setSource(ChatSourceEnum.api);
    store.setChatId();
    expect(useChatStore.getState().chatId).toBe('test-generated-id');
    expect(useChatStore.getState().lastChatIdMap[ChatSourceEnum.api]).toBe('test-generated-id');
  });

  it('should set appId from lastChatAppId if not set', () => {
    useChatStore.setState({
      appId: '',
      lastChatAppId: 'last-app-id',
      source: undefined,
      chatId: '',
      chatScopeKey: '',
      lastChatIdMap: {},
      lastPane: undefined,
      outLinkAuthData: {}
    });
    const store = useChatStore.getState();
    store.setSource(ChatSourceEnum.api);
    expect(useChatStore.getState().appId).toBe('last-app-id');
  });

  it('should set lastPane to undefined by default', () => {
    expect(useChatStore.getState().lastPane).toBeUndefined();
  });

  describe('会话作用域隔离（分享链接）', () => {
    const linkA = 'share:linkA';
    const linkB = 'share:linkB';

    it('新 tab 打开同一条分享链接：恢复该链接上一次的会话', () => {
      const store = useChatStore.getState();

      store.setSource(ChatSourceEnum.share, linkA);
      store.setChatId('chat-of-link-A');

      // 模拟新 tab
      resetTabState();
      store.setSource(ChatSourceEnum.share, linkA);
      expect(useChatStore.getState().chatId).toBe('chat-of-link-A');
    });

    it('新 tab 打开另一条分享链接：不恢复上一条链接的会话', () => {
      const store = useChatStore.getState();

      store.setSource(ChatSourceEnum.share, linkA);
      store.setChatId('chat-of-link-A');

      // 模拟新 tab 打开链接 B（同应用、不同 shareId）
      resetTabState();
      store.setSource(ChatSourceEnum.share, linkB);

      const state = useChatStore.getState();
      expect(state.chatId).not.toBe('chat-of-link-A');
      expect(state.chatId).toBe('test-generated-id');
      expect(state.chatScopeKey).toBe(linkB);
    });

    it('同 tab 内从链接 A 切到链接 B：强制新建，不串 A 的 chatId', () => {
      const store = useChatStore.getState();

      store.setSource(ChatSourceEnum.share, linkA);
      store.setChatId('chat-of-link-A');

      store.setSource(ChatSourceEnum.share, linkB);

      const state = useChatStore.getState();
      expect(state.chatId).not.toBe('chat-of-link-A');
      expect(state.chatScopeKey).toBe(linkB);
    });

    it('同作用域重复 setSource 不重置已有会话', () => {
      const store = useChatStore.getState();

      store.setSource(ChatSourceEnum.share, linkA);
      store.setChatId('chat-of-link-A');
      store.setSource(ChatSourceEnum.share, linkA);

      expect(useChatStore.getState().chatId).toBe('chat-of-link-A');
    });

    it('两条链接各自维护会话，互不覆盖', () => {
      const store = useChatStore.getState();

      store.setSource(ChatSourceEnum.share, linkA);
      store.setChatId('chat-of-link-A');

      store.setSource(ChatSourceEnum.share, linkB);
      store.setChatId('chat-of-link-B');

      expect(useChatStore.getState().lastChatIdMap).toEqual({
        [linkA]: 'chat-of-link-A',
        [linkB]: 'chat-of-link-B'
      });

      // 各自回到自己的链接时恢复各自的会话
      resetTabState();
      store.setSource(ChatSourceEnum.share, linkB);
      expect(useChatStore.getState().chatId).toBe('chat-of-link-B');

      resetTabState();
      store.setSource(ChatSourceEnum.share, linkA);
      expect(useChatStore.getState().chatId).toBe('chat-of-link-A');
    });

    it('不传 scopeKey 时按 source 作为作用域（正常对话页行为不变）', () => {
      const store = useChatStore.getState();

      store.setSource(ChatSourceEnum.online);
      store.setChatId('chat-online');

      expect(useChatStore.getState().chatScopeKey).toBe(ChatSourceEnum.online);
      expect(useChatStore.getState().lastChatIdMap[ChatSourceEnum.online]).toBe('chat-online');

      // 来源改变：强制新建
      store.setSource(ChatSourceEnum.test);
      expect(useChatStore.getState().chatId).toBe('test-generated-id');
    });
  });
});

describe('createCustomStorage', () => {
  beforeEach(() => {
    mockStorage.clear.mockClear();
    mockStorage.getItem.mockClear();
    mockStorage.setItem.mockClear();
    mockStorage.removeItem.mockClear();
  });

  it('should store session and local data separately', () => {
    const storage = createCustomStorage();
    const testData = {
      state: {
        source: 'session-data',
        appId: 'session-data',
        chatId: 'session-data',
        chatScopeKey: 'session-data',
        lastChatIdMap: { 'share:linkA': 'local-data' },
        lastChatAppId: 'local-data',
        lastPane: 'local-data'
      },
      version: 0
    };

    mockStorage.getItem.mockReturnValue('{}');
    storage.setItem('test', JSON.stringify(testData));

    expect(mockStorage.setItem).toHaveBeenCalledTimes(2);
  });

  it('should merge session and local data when getting item', () => {
    const storage = createCustomStorage();

    mockStorage.getItem
      .mockReturnValueOnce(
        JSON.stringify({
          state: { source: 'session-data' },
          version: 0
        })
      )
      .mockReturnValueOnce(
        JSON.stringify({
          state: { lastChatIdMap: { 'share:linkA': 'local-data' } },
          version: 0
        })
      );

    const result = JSON.parse(storage.getItem('test'));
    expect(result.state).toEqual({
      source: 'session-data',
      lastChatIdMap: { 'share:linkA': 'local-data' }
    });
  });

  it('should remove items from both storages', () => {
    const storage = createCustomStorage();
    storage.removeItem('test');
    expect(mockStorage.removeItem).toHaveBeenCalledTimes(2);
    expect(mockStorage.removeItem).toHaveBeenCalledWith('test');
  });
});
