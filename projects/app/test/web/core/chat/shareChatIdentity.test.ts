import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getShareChatIdentity } from '@/web/core/chat/utils/shareChat';
import { useChatStore, createCustomStorage } from '@/web/core/chat/context/useChatStore';
import { useShareChatStore } from '@/web/core/chat/storeShareChat';

const storage = vi.hoisted(() => {
  const createStorage = () => {
    const data = new Map<string, string>();
    return {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
      removeItem: (key: string) => data.delete(key),
      clear: () => data.clear()
    };
  };
  const local = createStorage();
  const session = createStorage();
  vi.stubGlobal('localStorage', local);
  vi.stubGlobal('sessionStorage', session);
  return { local, session };
});

const anonymous = {
  shareId: 'anonymous-link',
  allowAnonymous: true,
  localUId: 'shareChat-X'
};
const member = {
  shareId: 'login-link',
  allowAnonymous: false,
  loginUId: 'member-1'
};

const openShare = (params: Parameters<typeof getShareChatIdentity>[0], appId = 'app-1') => {
  const identity = getShareChatIdentity(params);
  useChatStore.getState().initShareChat({ ...identity, shareId: params.shareId, appId });
  return useChatStore.getState();
};

beforeEach(() => {
  storage.local.clear();
  storage.session.clear();
  useChatStore.setState({
    source: undefined,
    appId: '',
    chatId: '',
    lastChatId: '',
    lastChatAppId: '',
    shareChatScope: '',
    outLinkAuthData: {}
  });
  useShareChatStore.setState({ localUId: undefined, loaded: true });
});

describe('share identity selection', () => {
  it('keeps anonymous identity even when the browser has a logged-in user', () => {
    expect(getShareChatIdentity({ ...anonymous, loginUId: 'member-1' })).toEqual(
      getShareChatIdentity(anonymous)
    );
  });

  it('requires the current login identity for a non-anonymous link', () => {
    expect(getShareChatIdentity({ ...member, localUId: 'shareChat-X' }).outLinkUid).toBe(
      'member-1'
    );
    expect(
      getShareChatIdentity({ ...member, loginUId: '', localUId: 'shareChat-X' }).outLinkUid
    ).toBe('');
  });

  it('rejects a persisted member ID on anonymous links, including the default mode', () => {
    for (const allowAnonymous of [true, undefined]) {
      expect(getShareChatIdentity({ ...anonymous, allowAnonymous, localUId: 'member-1' })).toEqual({
        outLinkUid: '',
        scope: ''
      });
    }
  });

  it('preserves external identity precedence and does not persist raw tokens in scopes', () => {
    const params = { ...member, authToken: 'secret-token', customUid: 'external-user' };
    const identity = getShareChatIdentity(params);
    expect(identity.outLinkUid).toBe('secret-token');
    expect(identity.scope).not.toContain('secret-token');
    expect(getShareChatIdentity({ ...params, authToken: '' }).outLinkUid).toBe('external-user');
  });

  it('isolates links, members, authentication modes and external identities', () => {
    const identities = [
      member,
      { ...member, shareId: 'another-link' },
      { ...member, loginUId: 'member-2' },
      { ...member, customUid: 'member-1' },
      { ...member, authToken: 'member-1' },
      { ...member, authToken: 'member-1', allowAnonymous: true }
    ].map((params) => getShareChatIdentity(params).scope);
    expect(new Set(identities).size).toBe(identities.length);
  });
});

describe('share chat restoration', () => {
  it('restores chat A after another tab logs in, without changing the anonymous UID', async () => {
    useShareChatStore.getState().setLocalUId('shareChat-X');
    openShare(anonymous).setChatId('chat-A');
    const anonymousTab = storage.session.getItem('chatStore')!;

    storage.session.clear();
    await useChatStore.persist.rehydrate();
    openShare(member, 'app-2').setChatId('chat-B');

    storage.session.setItem('chatStore', anonymousTab);
    await useChatStore.persist.rehydrate();
    await useShareChatStore.persist.rehydrate();
    expect(useShareChatStore.getState().localUId).toBe('shareChat-X');
    const restored = openShare({ ...anonymous, localUId: useShareChatStore.getState().localUId });
    expect(restored.chatId).toBe('chat-A');
    expect(restored.outLinkAuthData.outLinkUid).toBe('shareChat-X');
  });

  it('restores each link independently in the same tab, including links to the same app', () => {
    openShare(anonymous).setChatId('chat-A');
    const otherLink = { ...anonymous, shareId: 'another-link' };
    expect(openShare(otherLink).chatId).not.toBe('chat-A');
    useChatStore.getState().setChatId('chat-B');
    expect(openShare(anonymous).chatId).toBe('chat-A');
    expect(openShare(otherLink).chatId).toBe('chat-B');
  });

  it('restores only the selected member history after an account switch', () => {
    openShare(member).setChatId('member-1-chat');
    const otherMember = { ...member, loginUId: 'member-2' };
    expect(openShare(otherMember).chatId).not.toBe('member-1-chat');
    useChatStore.getState().setChatId('member-2-chat');
    expect(openShare(member).chatId).toBe('member-1-chat');
    expect(openShare(otherMember).chatId).toBe('member-2-chat');
  });

  it('does not adopt a legacy chat whose identity scope is unknown', () => {
    useChatStore.setState({
      source: 'share',
      appId: 'app-1',
      chatId: 'legacy-chat',
      lastChatId: 'share-legacy-chat',
      shareChatScope: ''
    });
    expect(openShare(anonymous).chatId).not.toBe('legacy-chat');
  });

  it('discards the old chat after an invalid anonymous UID has been replaced', () => {
    openShare(anonymous).setChatId('chat-A');
    expect(openShare({ ...anonymous, localUId: 'shareChat-Y' }).chatId).not.toBe('chat-A');
  });

  it('restores the latest scoped chat in a fresh tab', () => {
    openShare(anonymous).setChatId('chat-A');
    openShare(member).setChatId('chat-B');
    useChatStore.setState({ source: undefined, chatId: '', shareChatScope: '' });
    expect(openShare(anonymous).chatId).toBe('chat-A');
  });

  it('persists the initial chat ID even when sending the first message does not change it', () => {
    const initialChatId = openShare(anonymous).chatId;
    useChatStore.setState({ source: undefined, chatId: '', shareChatScope: '' });
    expect(openShare(anonymous).chatId).toBe(initialChatId);
  });

  it('keeps a tab on its own chat when another tab changes the same scope history', () => {
    openShare(anonymous).setChatId('tab-A-chat');
    const tabA = storage.session.getItem('chatStore')!;
    openShare(anonymous).setChatId('tab-B-chat');
    const saved = JSON.parse(tabA).state;
    useChatStore.setState(saved);
    expect(openShare(anonymous).chatId).toBe('tab-A-chat');
  });

  it('stores the active scope only in sessionStorage alongside the active chat', () => {
    openShare(anonymous).setChatId('chat-A');
    const session = JSON.parse(storage.session.getItem('chatStore')!).state;
    const local = JSON.parse(storage.local.getItem('chatStore')!).state;
    expect(session.shareChatScope).toBe(getShareChatIdentity(anonymous).scope);
    expect(session.chatId).toBe('chat-A');
    expect(local).not.toHaveProperty('shareChatScope');
    expect(local).not.toHaveProperty('chatId');
    expect(JSON.parse(createCustomStorage().getItem('chatStore')).state.shareChatScope).toBe(
      session.shareChatScope
    );
  });

  it('preserves ordinary chat history and clears share scope when leaving the share page', () => {
    useChatStore.getState().setSource('api');
    useChatStore.getState().setChatId('ordinary-chat');
    openShare(anonymous).setChatId('share-chat');
    expect(useChatStore.getState().lastChatId).toBe('api-ordinary-chat');
    useChatStore.getState().setSource('api');
    expect(useChatStore.getState().shareChatScope).toBe('');
    expect(useChatStore.getState().chatId).not.toBe('share-chat');
  });
});
