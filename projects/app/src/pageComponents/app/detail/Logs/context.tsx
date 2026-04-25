import React, { createContext, useContext } from 'react';
import type { ChatSourceEnum } from '@fastgpt/global/core/chat/constants';
import type { DateRangeType } from '@fastgpt/web/components/common/DateRangePicker';
import type { UserIpTypeValue } from './UserIpTypeFilter';
import type { AppLogKeysType } from '@fastgpt/global/core/app/logs/type';

type FeedbackType = 'all' | 'has_feedback' | 'good' | 'bad';

export type LogsFilterContextType = {
  // 公共筛选（来源 + 日期）
  chatSources: ChatSourceEnum[];
  setChatSources: (value: ChatSourceEnum[]) => void;
  isSelectAllSource: boolean;
  setIsSelectAllSource: React.Dispatch<React.SetStateAction<boolean>>;
  dateRange: DateRangeType;
  setDateRange: (value: DateRangeType) => void;

  // 表格专属：成员筛选
  selectTmbIds: string[];
  setSelectTmbIds: (val: string[]) => void;
  isSelectAllTmb: boolean;
  setIsSelectAllTmb: React.Dispatch<React.SetStateAction<boolean>>;

  // 表格专属：搜索
  chatSearch: string;
  setChatSearch: React.Dispatch<React.SetStateAction<string>>;

  // 表格专属：列配置
  logKeys: AppLogKeysType[];
  setLogKeys: (keys: AppLogKeysType[] | undefined) => void;
  showSyncPopover: boolean;
  teamLogKeys: AppLogKeysType[];
  fetchLogKeys: () => Promise<any>;

  // 表格专属：列级过滤（用于 API 参数 + 列头渲染）
  feedbackType: FeedbackType;
  setFeedbackType: React.Dispatch<React.SetStateAction<FeedbackType>>;
  unreadOnly: boolean;
  setUnreadOnly: React.Dispatch<React.SetStateAction<boolean>>;
  userIpType: UserIpTypeValue;
  setUserIpType: React.Dispatch<React.SetStateAction<UserIpTypeValue>>;

  // 总数（用于导出确认文案）
  logsTotal: number;
  setLogsTotal: React.Dispatch<React.SetStateAction<number>>;
};

const LogsFilterContext = createContext<LogsFilterContextType>({} as LogsFilterContextType);

export const useLogsFilter = () => useContext(LogsFilterContext);

export default LogsFilterContext;
