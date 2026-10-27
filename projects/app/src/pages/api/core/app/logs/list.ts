import type { NextApiResponse } from 'next';
import { MongoChat } from '@fastgpt/service/core/chat/chatSchema';
import { MongoChatItem } from '@fastgpt/service/core/chat/chatItemSchema';
import { MongoChatItemResponse } from '@fastgpt/service/core/chat/chatItemResponseSchema';
import { Types } from '@fastgpt/service/common/mongo';
import { authApp } from '@fastgpt/service/support/permission/app/auth';
import { NextAPI } from '@/service/middleware/entry';
import { readFromSecondary } from '@fastgpt/service/common/mongo/utils';
import { parsePaginationRequest } from '@fastgpt/service/common/api/pagination';
import { addSourceMember } from '@fastgpt/service/support/user/utils';
import { replaceRegChars } from '@fastgpt/global/common/string/tools';
import { getLocationFromIp } from '@fastgpt/service/common/geo';
import { AppReadChatLogPerVal } from '@fastgpt/global/support/permission/app/constant';
import { FeedbackFilterEnum } from '@fastgpt/global/core/chat/constants';
import { CommonErrEnum } from '@fastgpt/global/common/error/code/common';
import type { ApiRequestProps } from '@fastgpt/service/type/next';
import { getLocale } from '@fastgpt/service/common/middle/i18n';
import { AppVersionCollectionName } from '@fastgpt/service/core/app/version/schema';
import {
  GetAppChatLogsBodySchema,
  GetAppChatLogsResponseSchema,
  type getAppChatLogsResponseType
} from '@fastgpt/global/openapi/core/app/log/api';

async function handler(
  req: ApiRequestProps,
  _res: NextApiResponse
): Promise<getAppChatLogsResponseType> {
  const {
    appId,
    dateStart,
    dateEnd,
    sources,
    tmbIds,
    outLinkUids,
    chatSearch,
    feedbackType,
    feedbackFilter,
    unreadOnly,
    errorFilter
  } = GetAppChatLogsBodySchema.parse(req.body);

  const { pageSize = 20, offset } = parsePaginationRequest(req);

  if (!appId) {
    return Promise.reject(CommonErrEnum.missingParams);
  }

  // 凭证校验
  await authApp({
    req,
    authToken: true,
    appId,
    per: AppReadChatLogPerVal
  });

  // Build feedbackFilter MongoDB condition (used when feedbackType is not provided)
  const feedbackFilterCondition =
    !feedbackType && feedbackFilter && feedbackFilter.length > 0 && feedbackFilter.length < 3
      ? (() => {
          const hasGood = feedbackFilter.includes(FeedbackFilterEnum.good);
          const hasBad = feedbackFilter.includes(FeedbackFilterEnum.bad);
          const hasNo = feedbackFilter.includes(FeedbackFilterEnum.noFeedback);

          if (feedbackFilter.length === 1) {
            if (hasGood) return { hasGoodFeedback: true };
            if (hasBad) return { hasBadFeedback: true };
            return { hasGoodFeedback: { $ne: true }, hasBadFeedback: { $ne: true } };
          }
          // Two selected — exclude the missing one
          if (hasGood && hasBad)
            return { $or: [{ hasGoodFeedback: true }, { hasBadFeedback: true }] };
          if (hasGood && hasNo) return { hasBadFeedback: { $ne: true } };
          return { hasGoodFeedback: { $ne: true } };
        })()
      : {};

  const appObjectId = new Types.ObjectId(appId);

  const where = {
    appId: appObjectId,
    // Feedback type filtering (BEFORE pagination for performance)
    ...(feedbackType === 'has_feedback' &&
      !unreadOnly && {
        $or: [{ hasGoodFeedback: true }, { hasBadFeedback: true }]
      }),
    ...(feedbackType === 'has_feedback' &&
      unreadOnly && {
        $or: [{ hasUnreadGoodFeedback: true }, { hasUnreadBadFeedback: true }]
      }),
    ...(feedbackType === 'good' &&
      !unreadOnly && {
        hasGoodFeedback: true
      }),
    ...(feedbackType === 'good' &&
      unreadOnly && {
        hasUnreadGoodFeedback: true
      }),
    ...(feedbackType === 'bad' &&
      !unreadOnly && {
        hasBadFeedback: true
      }),
    ...(feedbackType === 'bad' &&
      unreadOnly && {
        hasUnreadBadFeedback: true
      }),
    ...feedbackFilterCondition,
    ...(errorFilter === 'has_error' && {
      errorCount: { $gt: 0 }
    }),
    ...(sources && { source: { $in: sources } }),
    // User filter: tmbIds(排除外链用户) 或 outLinkUids
    ...((tmbIds?.length || outLinkUids?.length) && {
      $or: [
        ...(tmbIds?.length
          ? [
              {
                tmbId: { $in: tmbIds.map((id) => new Types.ObjectId(id)) },
                outLinkUid: { $in: [null, ''] }
              }
            ]
          : []),
        ...(outLinkUids?.length ? [{ outLinkUid: { $in: outLinkUids } }] : [])
      ]
    }),
    updateTime: {
      $gte: new Date(dateStart),
      $lte: new Date(dateEnd)
    },
    ...(chatSearch
      ? {
          $or: [
            { chatId: { $regex: new RegExp(`${replaceRegChars(chatSearch)}`, 'i') } },
            { title: { $regex: new RegExp(`${replaceRegChars(chatSearch)}`, 'i') } },
            { customTitle: { $regex: new RegExp(`${replaceRegChars(chatSearch)}`, 'i') } }
          ]
        }
      : undefined)
  };

  // Execute both queries
  const [listResult, total] = await Promise.all([
    // Execute the main aggregation
    // 注意：不要在这里对 chatitems/chatitemresponses 做 $expr 式 $lookup。
    // MongoDB 4.4 下 $expr + let 无法命中子集合索引，会退化成每条 chat 一次全表扫描。
    // 统计数据改由下方两次普通 $in 聚合获取（可稳定命中 {appId, chatId} 索引）。
    MongoChat.aggregate(
      [
        { $match: where },
        { $sort: { updateTime: -1 } },
        { $skip: offset },
        { $limit: pageSize },
        // Match app versions (use simple lookup for better performance with index)
        {
          $lookup: {
            from: AppVersionCollectionName,
            localField: 'appVersionId',
            foreignField: '_id',
            as: 'versionData'
          }
        },
        {
          $addFields: {
            versionName: { $ifNull: [{ $arrayElemAt: ['$versionData.versionName', 0] }, null] }
          }
        },
        {
          $project: {
            _id: { $toString: '$_id' },
            chatId: 1,
            title: 1,
            customTitle: 1,
            source: 1,
            sourceName: 1,
            updateTime: 1,
            createTime: 1,
            errorCount: { $ifNull: ['$errorCount', 0] },
            outLinkUid: 1,
            tmbId: {
              $cond: {
                if: { $eq: ['$tmbId', null] },
                then: null,
                else: { $toString: '$tmbId' }
              }
            },
            versionName: 1,
            region: '$metadata.originIp'
          }
        }
      ],
      { ...readFromSecondary }
    ),
    // Execute the count pipeline
    MongoChat.countDocuments(where, { ...readFromSecondary })
  ]);

  // 分页内的 chatId 集合，用于批量统计
  const chatIds = listResult.map((item) => item.chatId);

  // 单条 chat 的统计信息（与原 $lookup 版本逐字段等价）
  type ChatItemStat = {
    _id: string;
    messageCount: number;
    totalResponseTime: number;
    aiMessageCount: number;
    adminMark: number;
    correctedCount: number;
    goodFeedback: number;
    badFeedback: number;
    customFeedback: number;
    totalPointsFromChatItem: number;
  };

  // 用普通 $match（appId + chatId $in）替代 $expr lookup，命中 {appId, chatId, ...} 索引；
  // 先 $project 裁剪字段，避免把 value/responseData 完整文档拉进内存
  const [chatItemStats, responseStats] = await Promise.all([
    chatIds.length
      ? MongoChatItem.aggregate<ChatItemStat>(
          [
            { $match: { appId: appObjectId, chatId: { $in: chatIds } } },
            {
              $project: {
                chatId: 1,
                obj: 1,
                durationSeconds: 1,
                adminFeedback: 1,
                correctionId: 1,
                userGoodFeedback: 1,
                userBadFeedback: 1,
                customFeedbacks: 1,
                'responseData.totalPoints': 1
              }
            },
            {
              $group: {
                _id: '$chatId',
                messageCount: { $sum: 1 },
                totalResponseTime: {
                  $sum: {
                    $cond: [{ $eq: ['$obj', 'AI'] }, { $ifNull: ['$durationSeconds', 0] }, 0]
                  }
                },
                aiMessageCount: {
                  $sum: {
                    $cond: [{ $eq: ['$obj', 'AI'] }, 1, 0]
                  }
                },
                adminMark: {
                  $sum: {
                    $cond: [{ $ifNull: ['$adminFeedback', false] }, 1, 0]
                  }
                },
                correctedCount: {
                  $sum: {
                    $cond: [{ $ifNull: ['$correctionId', false] }, 1, 0]
                  }
                },
                goodFeedback: {
                  $sum: {
                    $cond: [{ $ifNull: ['$userGoodFeedback', false] }, 1, 0]
                  }
                },
                badFeedback: {
                  $sum: {
                    $cond: [{ $ifNull: ['$userBadFeedback', false] }, 1, 0]
                  }
                },
                customFeedback: {
                  $sum: { $size: { $ifNull: ['$customFeedbacks', []] } }
                },
                totalPointsFromChatItem: {
                  $sum: {
                    $reduce: {
                      input: { $ifNull: ['$responseData', []] },
                      initialValue: 0,
                      in: { $add: ['$$value', { $ifNull: ['$$this.totalPoints', 0] }] }
                    }
                  }
                }
              }
            }
          ],
          { ...readFromSecondary }
        )
      : Promise.resolve([] as ChatItemStat[]),
    chatIds.length
      ? MongoChatItemResponse.aggregate<{ _id: string; totalPointsFromResponse: number }>(
          [
            { $match: { appId: appObjectId, chatId: { $in: chatIds } } },
            { $project: { chatId: 1, 'data.totalPoints': 1 } },
            {
              $group: {
                _id: '$chatId',
                totalPointsFromResponse: { $sum: { $ifNull: ['$data.totalPoints', 0] } }
              }
            }
          ],
          { ...readFromSecondary }
        )
      : Promise.resolve([] as { _id: string; totalPointsFromResponse: number }[])
  ]);

  const chatItemStatsMap = new Map(chatItemStats.map((stat) => [stat._id, stat]));
  const responsePointsMap = new Map(responseStats.map((stat) => [stat._id, stat.totalPointsFromResponse]));

  // 在应用侧把统计结果合并进列表，等价于原 $lookup + $addFields 逻辑
  const list = listResult.map((item) => {
    const stats = chatItemStatsMap.get(item.chatId);
    const aiMessageCount = stats?.aiMessageCount ?? 0;
    const totalResponseTime = stats?.totalResponseTime ?? 0;

    return {
      ...item,
      messageCount: stats?.messageCount ?? 0,
      userGoodFeedbackCount: stats?.goodFeedback ?? 0,
      userBadFeedbackCount: stats?.badFeedback ?? 0,
      customFeedbacksCount: stats?.customFeedback ?? 0,
      markCount: stats?.adminMark ?? 0,
      correctionCount: stats?.correctedCount ?? 0,
      averageResponseTime: aiMessageCount > 0 ? totalResponseTime / aiMessageCount : 0,
      totalPoints:
        (stats?.totalPointsFromChatItem ?? 0) + (responsePointsMap.get(item.chatId) ?? 0)
    };
  });

  const listWithRegion = list.map((item) => {
    const ip = item.region;
    const region = getLocationFromIp(ip, getLocale(req));

    return {
      ...item,
      originIp: ip,
      region: region || ip
    };
  });

  // 获取有 tmbId 的人员
  const listWithSourceMember = await addSourceMember({ list: listWithRegion });
  // 获取没有 tmbId 的人员
  const listWithoutTmbId = listWithRegion.filter((item) => !item.tmbId);
  return GetAppChatLogsResponseSchema.parse({
    list: listWithSourceMember.concat(listWithoutTmbId),
    total
  });
}

export default NextAPI(handler);
