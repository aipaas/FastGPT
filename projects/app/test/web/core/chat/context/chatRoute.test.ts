import { describe, expect, it } from 'vitest';
import { ChatSettingTabOptionEnum, ChatSidebarPaneEnum } from '@/pageComponents/chat/constants';
import {
  canShallowRouteInChat,
  getChatRouteQuery,
  getChatRuntimeAppId
} from '@/web/core/chat/context/chatRoute';

describe('chat route helpers', () => {
  it('uses the query appId as runtime state, including an empty appId', () => {
    expect(getChatRuntimeAppId({ queryAppId: 'query-app', initialAppId: 'initial-app' })).toBe(
      'query-app'
    );
    expect(getChatRuntimeAppId({ queryAppId: '', initialAppId: 'initial-app' })).toBe('');
  });

  it('falls back to the server appId before the query is ready', () => {
    expect(getChatRuntimeAppId({ queryAppId: undefined, initialAppId: 'initial-app' })).toBe(
      'initial-app'
    );
  });

  it('builds pane query and removes a stale setting tab', () => {
    expect(
      getChatRouteQuery({
        currentQuery: { tab: ChatSettingTabOptionEnum.HOME, parentId: 'folder-id' },
        appId: '',
        pane: ChatSidebarPaneEnum.TEAM_APPS
      })
    ).toEqual({
      parentId: 'folder-id',
      appId: '',
      pane: ChatSidebarPaneEnum.TEAM_APPS
    });
  });

  it('only enables shallow routing for the internal chat page', () => {
    expect(canShallowRouteInChat({ pathname: '/chat', fromPublish: undefined })).toBe(true);
    expect(canShallowRouteInChat({ pathname: '/chat', fromPublish: '1' })).toBe(false);
    expect(canShallowRouteInChat({ pathname: '/chat/share', fromPublish: undefined })).toBe(false);
  });
});
