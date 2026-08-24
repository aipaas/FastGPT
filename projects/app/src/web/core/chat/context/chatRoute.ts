import type { ParsedUrlQuery } from 'querystring';
import type {
  ChatSettingTabOptionEnum,
  ChatSidebarPaneEnum
} from '@/pageComponents/chat/constants';

export const getChatRuntimeAppId = ({
  queryAppId,
  initialAppId
}: {
  queryAppId: ParsedUrlQuery['appId'];
  initialAppId: string;
}) => (typeof queryAppId === 'string' ? queryAppId : initialAppId);

export const getChatRouteQuery = ({
  currentQuery,
  appId,
  pane,
  tab
}: {
  currentQuery: ParsedUrlQuery;
  appId: string;
  pane: ChatSidebarPaneEnum;
  tab?: ChatSettingTabOptionEnum;
}): ParsedUrlQuery => {
  const query: ParsedUrlQuery = {
    ...currentQuery,
    appId,
    pane
  };

  if (tab) {
    query.tab = tab;
  } else {
    delete query.tab;
  }

  return query;
};

export const canShallowRouteInChat = ({
  pathname,
  fromPublish
}: {
  pathname: string;
  fromPublish: ParsedUrlQuery['fromPublish'];
}) => pathname === '/chat' && !fromPublish;
