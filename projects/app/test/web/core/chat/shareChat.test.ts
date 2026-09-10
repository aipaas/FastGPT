import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getShareChatIdentity } from '@/web/core/chat/shareChatIdentity';

const createMemoryStorage = () => {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
    clear: () => values.clear()
  };
};

const anonymousParams = {
  appId: 'app-a',
  shareId: 'share-a',
  allowAnonymous: true,
  localUId: 'shareChat-original'
};

describe('share chat identity', () => {
  it('keeps the anonymous identity even when the browser has a logged-in user', () => {
    expect(getShareChatIdentity({ ...anonymousParams, loginTmbId: 'member-a' })).toEqual(
      getShareChatIdentity(anonymousParams)
    );
  });

  it('uses the verified member only for links requiring login', () => {
    expect(
      getShareChatIdentity({
        ...anonymousParams,
        allowAnonymous: false,
        loginTmbId: 'member-a'
      }).outLinkUid
    ).toBe('member-a');
  });

  it.each([{}, { authToken: 'token' }, { customUid: 'custom' }])(
    'does not initialize a login-only link before authentication: %j',
    (externalIdentity) => {
      expect(
        getShareChatIdentity({ ...anonymousParams, ...externalIdentity, allowAnonymous: false })
      ).toEqual({ outLinkUid: '', scope: '' });
    }
  );

  it('does not use a legacy persisted member ID as an anonymous identity', () => {
    expect(getShareChatIdentity({ ...anonymousParams, localUId: 'member-a' })).toEqual({
      outLinkUid: '',
      scope: ''
    });
  });

  it('preserves external identity priority without persisting the raw token in the scope', () => {
    const identity = getShareChatIdentity({
      ...anonymousParams,
      authToken: 'private-token',
      customUid: 'custom-user'
    });
    expect(identity.outLinkUid).toBe('private-token');
    expect(identity.scope).toMatch(/^[a-f0-9]{64}$/);
    expect(identity.scope).not.toContain('private-token');
    expect(getShareChatIdentity({ ...anonymousParams, customUid: 'custom-user' }).outLinkUid).toBe(
      'custom-user'
    );
  });

  it('isolates app, link, mode, member and external identity scopes', () => {
    const variants = [
      anonymousParams,
      { ...anonymousParams, appId: 'app-b' },
      { ...anonymousParams, shareId: 'share-b' },
      { ...anonymousParams, localUId: 'shareChat-other' },
      { ...anonymousParams, allowAnonymous: false, loginTmbId: 'member-a' },
      { ...anonymousParams, allowAnonymous: false, loginTmbId: 'member-b' },
      { ...anonymousParams, customUid: anonymousParams.localUId },
      { ...anonymousParams, authToken: anonymousParams.localUId },
      { ...anonymousParams, allowAnonymous: false, loginTmbId: 'member-a', authToken: 'token' },
      { ...anonymousParams, allowAnonymous: false, loginTmbId: 'member-b', authToken: 'token' }
    ];
    expect(new Set(variants.map((params) => getShareChatIdentity(params).scope)).size).toBe(
      variants.length
    );
  });
});

describe('share chat persistence', () => {
  let local: ReturnType<typeof createMemoryStorage>;
  let session: ReturnType<typeof createMemoryStorage>;
  let chatStore: typeof import('@/web/core/chat/context/useChatStore').useChatStore;
  let shareStore: typeof import('@/web/core/chat/storeShareChat').useShareChatStore;

  const initChat = (params: Parameters<typeof getShareChatIdentity>[0]) => {
    chatStore.getState().initShareChat({
      appId: params.appId,
      shareId: params.shareId,
      ...getShareChatIdentity(params)
    });
  };

  beforeEach(async () => {
    vi.resetModules();
    local = createMemoryStorage();
    session = createMemoryStorage();
    vi.stubGlobal('localStorage', local);
    vi.stubGlobal('sessionStorage', session);
    chatStore = (await import('@/web/core/chat/context/useChatStore')).useChatStore;
    shareStore = (await import('@/web/core/chat/storeShareChat')).useShareChatStore;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('preserves conversation A after using a login-only link and refreshing', async () => {
    shareStore.setState({ localUId: anonymousParams.localUId });
    initChat(anonymousParams);
    chatStore.getState().setChatId('conversation-a');
    const anonymousSession = session.getItem('chatStore')!;

    session.clear();
    initChat({
      ...anonymousParams,
      appId: 'app-b',
      shareId: 'share-b',
      allowAnonymous: false,
      loginTmbId: 'member-a'
    });
    chatStore.getState().setChatId('conversation-b');
    expect(chatStore.getState().outLinkAuthData.outLinkUid).toBe('member-a');
    expect(shareStore.getState().localUId).toBe(anonymousParams.localUId);

    session.setItem('chatStore', anonymousSession);
    await chatStore.persist.rehydrate();
    await shareStore.persist.rehydrate();
    shareStore.getState().initLocalUId();
    initChat({ ...anonymousParams, localUId: shareStore.getState().localUId });

    expect(chatStore.getState().chatId).toBe('conversation-a');
    expect(chatStore.getState().outLinkAuthData).toEqual({
      shareId: 'share-a',
      outLinkUid: 'shareChat-original'
    });
    expect(JSON.parse(local.getItem('shareChatStore')!).state).toEqual({
      localUId: 'shareChat-original'
    });
  });

  it('restores each link independently, including links for the same application', () => {
    initChat(anonymousParams);
    chatStore.getState().setChatId('conversation-a');
    initChat({ ...anonymousParams, shareId: 'share-b' });
    expect(chatStore.getState().chatId).not.toBe('conversation-a');
    chatStore.getState().setChatId('conversation-b');
    initChat(anonymousParams);
    expect(chatStore.getState().chatId).toBe('conversation-a');
    initChat({ ...anonymousParams, shareId: 'share-b' });
    expect(chatStore.getState().chatId).toBe('conversation-b');
  });

  it('does not restore another account or anonymous conversation on the same link', () => {
    initChat(anonymousParams);
    chatStore.getState().setChatId('anonymous-chat');
    const loginParams = { ...anonymousParams, allowAnonymous: false, loginTmbId: 'member-a' };
    initChat(loginParams);
    expect(chatStore.getState().chatId).not.toBe('anonymous-chat');
    chatStore.getState().setChatId('member-a-chat');
    initChat({ ...loginParams, loginTmbId: 'member-b' });
    expect(chatStore.getState().chatId).not.toBe('member-a-chat');
    initChat(loginParams);
    expect(chatStore.getState().chatId).toBe('member-a-chat');
    initChat(anonymousParams);
    expect(chatStore.getState().chatId).toBe('anonymous-chat');
  });

  it('ignores legacy unscoped session and last chat IDs', () => {
    chatStore.setState({
      source: 'share',
      appId: 'app-a',
      chatId: 'legacy-session-chat',
      lastChatId: 'share-legacy-last-chat'
    });
    initChat(anonymousParams);
    expect(chatStore.getState().chatId).not.toBe('legacy-session-chat');
    expect(chatStore.getState().chatId).not.toBe('legacy-last-chat');
  });

  it('restores the scoped last conversation when opening a new tab', async () => {
    initChat(anonymousParams);
    chatStore.getState().setChatId('conversation-a');
    session.clear();
    vi.resetModules();
    chatStore = (await import('@/web/core/chat/context/useChatStore')).useChatStore;
    initChat(anonymousParams);
    expect(chatStore.getState().chatId).toBe('conversation-a');
  });

  it('keeps the active tab conversation when another tab changes the shared last conversation', async () => {
    initChat(anonymousParams);
    chatStore.getState().setChatId('active-tab-chat');
    const stored = JSON.parse(local.getItem('chatStore')!);
    stored.state.lastShareChatIds[getShareChatIdentity(anonymousParams).scope] = 'other-tab-chat';
    local.setItem('chatStore', JSON.stringify(stored));
    await chatStore.persist.rehydrate();
    initChat(anonymousParams);
    expect(chatStore.getState().chatId).toBe('active-tab-chat');
  });

  it('persists the active scope only in session storage', () => {
    initChat(anonymousParams);
    const scope = getShareChatIdentity(anonymousParams).scope;
    expect(JSON.parse(session.getItem('chatStore')!).state.shareChatScope).toBe(scope);
    expect(JSON.parse(local.getItem('chatStore')!).state.shareChatScope).toBeUndefined();
    expect(JSON.parse(local.getItem('chatStore')!).state.lastShareChatIds[scope]).toBe(
      chatStore.getState().chatId
    );
  });

  it('does not drop histories written by another tab with a different scope', () => {
    chatStore.setState({ lastShareChatIds: { 'other-tab-scope': 'old-chat' } });
    initChat(anonymousParams);
    const stored = JSON.parse(local.getItem('chatStore')!);
    stored.state.lastShareChatIds['other-tab-scope'] = 'other-tab-chat';
    local.setItem('chatStore', JSON.stringify(stored));
    chatStore.getState().setChatId('updated-chat');
    expect(JSON.parse(local.getItem('chatStore')!).state.lastShareChatIds).toMatchObject({
      'other-tab-scope': 'other-tab-chat',
      [getShareChatIdentity(anonymousParams).scope]: 'updated-chat'
    });
  });

  it('ignores initialization without a verified identity', () => {
    const initialState = chatStore.getState();
    initChat({ ...anonymousParams, allowAnonymous: false });
    expect(chatStore.getState()).toBe(initialState);
  });

  it('preserves existing anonymous IDs and replaces legacy member IDs only once', () => {
    shareStore.setState({ localUId: 'shareChat-existing' });
    shareStore.getState().initLocalUId();
    expect(shareStore.getState().localUId).toBe('shareChat-existing');
    shareStore.setState({ localUId: 'member-a' });
    shareStore.getState().initLocalUId();
    const anonymousUid = shareStore.getState().localUId;
    expect(anonymousUid).toMatch(/^shareChat-/);
    shareStore.getState().initLocalUId();
    expect(shareStore.getState().localUId).toBe(anonymousUid);
  });

  it('waits for hydration before generating an anonymous identity', () => {
    shareStore.setState({ loaded: false, localUId: undefined });
    shareStore.getState().initLocalUId();
    expect(shareStore.getState().localUId).toBeUndefined();
  });

  it('synchronizes scoped histories without changing the active tab or repeating storage writes', async () => {
    const browser = { addEventListener: vi.fn(), removeEventListener: vi.fn() };
    vi.stubGlobal('window', browser);
    vi.resetModules();
    chatStore = (await import('@/web/core/chat/context/useChatStore')).useChatStore;
    initChat(anonymousParams);
    chatStore.getState().setChatId('active-chat');
    const scope = chatStore.getState().shareChatScope;
    const listener = browser.addEventListener.mock.calls.find(([event]) => event === 'storage')![1];
    const event = {
      key: 'chatStore',
      storageArea: local,
      newValue: JSON.stringify({
        state: {
          shareChatScope: 'other-tab-scope',
          chatId: 'other-chat',
          lastShareChatIds: { 'other-tab-scope': 'other-chat' }
        }
      })
    };
    const write = vi.spyOn(local, 'setItem');
    listener(event);
    expect(chatStore.getState().shareChatScope).toBe(scope);
    expect(chatStore.getState().chatId).toBe('active-chat');
    expect(chatStore.getState().lastShareChatIds).toMatchObject({
      [scope]: 'active-chat',
      'other-tab-scope': 'other-chat'
    });
    write.mockClear();
    listener(event);
    expect(write).not.toHaveBeenCalled();
  });
});
