import { create, devtools, persist, immer } from '@fastgpt/web/common/zustand';
import { getNanoid } from '@fastgpt/global/common/string/tools';

type State = {
  localUId?: string;
  initLocalUId: () => void;
  loaded: boolean;
};

export const useShareChatStore = create<State>()(
  devtools(
    persist(
      immer((set, get) => ({
        localUId: undefined,
        initLocalUId() {
          if (!get().loaded || get().localUId?.startsWith('shareChat-')) return;
          set({ localUId: `shareChat-${Date.now()}-${getNanoid(24)}` });
        },
        loaded: false
      })),
      {
        name: 'shareChatStore',
        onRehydrateStorage: () => (state) => {
          if (state) {
            state.loaded = true;
          }
        },
        partialize: (state) => ({
          localUId: state.localUId
        })
      }
    )
  )
);
