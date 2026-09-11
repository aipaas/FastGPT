import { create, createJSONStorage, devtools, persist, immer } from '@fastgpt/web/common/zustand';
import { getNanoid } from '@fastgpt/global/common/string/tools';
import { type OutLinkChatAuthProps } from '@fastgpt/global/support/permission/chat';
import type { ChatSourceEnum } from '@fastgpt/global/core/chat/constants';
import { ChatSidebarPaneEnum } from '@/pageComponents/chat/constants';

type State = {
  source?: `${ChatSourceEnum}`;
  /**
   * 设置来源。
   * @param scopeKey 会话作用域 key，缺省等于 source。分享链接传 `share:${shareId}`，
   *   让不同分享链接各自维护"上一次会话"，避免互相恢复对方的 chatId。
   */
  setSource: (e: `${ChatSourceEnum}`, scopeKey?: string) => any;

  appId: string;
  setAppId: (e: string) => any;
  lastChatAppId: string;
  setLastChatAppId: (e: string) => any;

  /** 当前标签页所处的会话作用域，与 source 同为 tab 级状态 */
  chatScopeKey: string;
  /** 各会话作用域各自的上一次会话：scopeKey -> chatId。全局持久化，跨 tab 共享 */
  lastChatIdMap: Record<string, string>;
  chatId: string;
  setChatId: (e?: string) => any;

  lastPane: ChatSidebarPaneEnum;
  setLastPane: (e: ChatSidebarPaneEnum) => any;

  outLinkAuthData: OutLinkChatAuthProps;
  setOutLinkAuthData: (e: OutLinkChatAuthProps) => any;
};

/** 按 tab 隔离的状态：存 sessionStorage，刷新保留、新 tab 为空，且不参与跨 tab 同步 */
const sessionKeys = ['source', 'chatId', 'appId', 'chatScopeKey'];

const createCustomStorage = () => {
  return {
    getItem: (name: string) => {
      const sessionData = JSON.parse(sessionStorage.getItem(name) || '{}');
      const localData = JSON.parse(localStorage.getItem(name) || '{}');

      return JSON.stringify({
        version: 0,
        state: {
          ...localData.state,
          ...sessionData.state
        }
      });
    },
    setItem: (name: string, value: string) => {
      const data = JSON.parse(value);

      // 分离 session 和 local 数据
      const sessionData = Object.fromEntries(
        Object.entries(data.state).filter(([key]) => sessionKeys.includes(key))
      );
      const localData = Object.fromEntries(
        Object.entries(data.state).filter(([key]) => !sessionKeys.includes(key))
      );

      // 分别存储
      if (Object.keys(sessionData).length > 0) {
        sessionStorage.setItem(name, JSON.stringify({ state: sessionData, version: 0 }));
      }
      if (Object.keys(localData).length > 0) {
        localStorage.setItem(name, JSON.stringify({ state: localData, version: 0 }));
      }
    },
    removeItem: (name: string) => {
      sessionStorage.removeItem(name);
      localStorage.removeItem(name);
    }
  };
};

/*
  appId chatId source 存在当前 tab 中，刷新浏览器不会丢失。
  lastChatIdMap 和 lastChatAppId 全局存储，切换 tab 或浏览器也不会丢失。
  用于首次 tab 进入对话时，恢复上一次的 chat（按会话作用域隔离，分享链接之间互不影响）。
*/
export const useChatStore = create<State>()(
  devtools(
    persist(
      immer((set) => ({
        source: undefined,
        setSource(e, scopeKey) {
          set((state) => {
            // 会话作用域：分享链接传 `share:${shareId}`，其余来源缺省即 source
            const key = scopeKey ?? e;

            if (!state.chatId) {
              // 当前 tab 还没有会话：恢复该作用域上一次的会话，没有则新建
              state.chatId = state.lastChatIdMap[key] ?? getNanoid(24);
            } else if (state.chatScopeKey !== key) {
              // 已处于别的会话作用域（来源改变，或同来源下切换分享链接）：强制新建
              state.chatId = getNanoid(24);
            }

            state.chatScopeKey = key;

            if (!state.appId && state.lastChatAppId) {
              state.appId = state.lastChatAppId;
            }

            state.source = e;
          });
        },
        appId: '',
        setAppId(e) {
          if (!e) return;

          set((state) => {
            state.appId = e;
            state.lastChatAppId = e;
          });
        },
        chatScopeKey: '',
        lastChatIdMap: {},
        chatId: '',
        setChatId(e) {
          const id = e || getNanoid(24);
          set((state) => {
            state.chatId = id;
            // chatScopeKey 由 setSource 写入；兜底用 source，都为空的极早期调用不落库
            const key = state.chatScopeKey || state.source;
            if (key) {
              state.lastChatIdMap[key] = id;
            }
          });
        },
        lastChatAppId: '',
        setLastChatAppId(e) {
          set((state) => {
            state.lastChatAppId = e;
          });
        },
        lastPane: ChatSidebarPaneEnum.HOME,
        setLastPane(e) {
          set((state) => {
            state.lastPane = e;
          });
        },
        outLinkAuthData: {},
        setOutLinkAuthData(e) {
          set((state) => {
            state.outLinkAuthData = e;
          });
        }
      })),
      {
        name: 'chatStore',
        storage: createJSONStorage(createCustomStorage),
        partialize: (state) => ({
          source: state.source,
          chatId: state.chatId,
          appId: state.appId,
          chatScopeKey: state.chatScopeKey,
          lastChatIdMap: state.lastChatIdMap,
          lastChatAppId: state.lastChatAppId,
          lastPane: state.lastPane
        })
      }
    )
  )
);

// Storage 事件监听器，用于跨 tab 同步
/** 值比较：lastChatIdMap 是对象引用，直接 !== 会每次都判定为已变更 */
const isSameStateValue = (a: unknown, b: unknown) =>
  a === b ||
  (typeof a === 'object' &&
    a !== null &&
    typeof b === 'object' &&
    b !== null &&
    JSON.stringify(a) === JSON.stringify(b));

const createStorageListener = (store: any) => {
  const handleStorageChange = (e: StorageEvent) => {
    if (e.key === 'chatStore' && e.newValue && e.storageArea === localStorage) {
      try {
        const newData = JSON.parse(e.newValue);
        const currentState = store.getState();

        // 只同步 localStorage 中的数据（非 session 数据）
        const updatedState: Partial<State> = {};
        let hasChanges = false;

        Object.entries(newData.state || {}).forEach(([key, value]) => {
          if (!sessionKeys.includes(key) && !isSameStateValue(currentState[key], value)) {
            (updatedState as any)[key] = value;
            hasChanges = true;
          }
        });

        if (hasChanges) {
          store.setState(updatedState);
        }
      } catch (error) {
        console.warn('Failed to parse storage event data:', error);
      }
    }
  };

  // 添加监听器
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', handleStorageChange);

    // 返回清理函数
    return () => {
      window.removeEventListener('storage', handleStorageChange);
    };
  }

  return () => {};
};

// 初始化存储事件监听器
if (typeof window !== 'undefined') {
  createStorageListener(useChatStore);
}

export { createCustomStorage };
