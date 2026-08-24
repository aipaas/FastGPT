import { describe, expect, it } from 'vitest';
import { ChatSettingTabOptionEnum, ChatSidebarPaneEnum } from '@/pageComponents/chat/constants';
import {
  getChatNavigationFromSearch,
  getChatNavigationUrl,
  normalizeChatNavigation
} from '@/web/core/chat/context/chatRoute';

describe('chat navigation helpers', () => {
  const fallback = normalizeChatNavigation({
    appId: 'app-1',
    pane: ChatSidebarPaneEnum.HOME,
    tab: ChatSettingTabOptionEnum.HOME
  });

  it('normalizes invalid pane and setting tab values', () => {
    expect(normalizeChatNavigation({ pane: 'invalid' as ChatSidebarPaneEnum })).toEqual({
      appId: '',
      pane: ChatSidebarPaneEnum.HOME,
      tab: ChatSettingTabOptionEnum.HOME,
      parentId: ''
    });
  });

  it('reads chat navigation from the browser search string', () => {
    expect(
      getChatNavigationFromSearch({
        search: '?appId=app-2&pane=ta&parentId=folder-1',
        fallback
      })
    ).toEqual({
      appId: 'app-2',
      pane: ChatSidebarPaneEnum.TEAM_APPS,
      tab: ChatSettingTabOptionEnum.HOME,
      parentId: 'folder-1'
    });
  });

  it('updates only chat-owned query fields and keeps unrelated query and hash values', () => {
    expect(
      getChatNavigationUrl({
        currentUrl: 'https://fastgpt.local/en/chat?fromPublish=1&tab=d&parentId=old#answer',
        navigation: {
          appId: 'app-2',
          pane: ChatSidebarPaneEnum.FAVORITE_APPS,
          tab: ChatSettingTabOptionEnum.DATA_DASHBOARD,
          parentId: 'folder-1'
        }
      })
    ).toBe('/en/chat?fromPublish=1&appId=app-2&pane=fa#answer');
  });

  it('writes setting tab and team folder only for their owning panes', () => {
    expect(
      getChatNavigationUrl({
        currentUrl: '/chat?foo=bar',
        navigation: {
          appId: '',
          pane: ChatSidebarPaneEnum.SETTING,
          tab: ChatSettingTabOptionEnum.LOG_DETAILS,
          parentId: 'folder-1'
        }
      })
    ).toBe('/chat?foo=bar&appId=&pane=s&tab=l');
  });
});
