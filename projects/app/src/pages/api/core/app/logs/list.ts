import type { NextApiResponse } from 'next';
import { MongoChat } from '@fastgpt/service/core/chat/chatSchema';
import { Types } from '@fastgpt/service/common/mongo';
import { authApp } from '@fastgpt/service/support/permission/app/auth';
import {
  ChatItemCollectionName,
  ChatItemResponseCollectionName
} from '@fastgpt/service/core/chat/constants';
import { NextAPI } from '@/service/middleware/entry';
import { readFromSecondary } from '@fastgpt/service/common/mongo/utils';
import { parsePaginationRequest } from '@fastgpt/service/common/api/pagination';
import { addSourceMember } from '@fastgpt/service/support/user/utils';
import { MongoTeamMember } from '@fastgpt/service/support/user/team/teamMemberSchema';
import { replaceRegChars } from '@fastgpt/global/common/string/tools';
import { getLocationFromIp } from '@fastgpt/service/common/geo';
import { AppReadChatLogPerVal } from '@fastgpt/global/support/permission/app/constant';
import { FeedbackFilterEnum, ChatSourceEnum } from '@fastgpt/global/core/chat/constants';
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

  const where = {
    appId: new Types.ObjectId(appId),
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
              },
              // 免密登录关闭的分享渠道：outLinkUid 即登录用户的 tmbId，团队成员筛选需额外匹配
              { source: ChatSourceEnum.share, outLinkUid: { $in: tmbIds } }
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
    MongoChat.aggregate(
      [
        { $match: where },
        { $sort: { updateTime: -1 } },
        { $skip: offset },
        { $limit: pageSize },
        // Match chat_items for other statistics
        {
          $lookup: {
            from: ChatItemCollectionName,
            let: { appId: new Types.ObjectId(appId), chatId: '$chatId' },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $and: [{ $eq: ['$appId', '$$appId'] }, { $eq: ['$chatId', '$$chatId'] }]
                  }
                }
              },
              {
                $group: {
                  _id: null,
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
            as: 'chatItemsData'
          }
        },
        // Match chatItemResponses
        {
          $lookup: {
            from: ChatItemResponseCollectionName,
            let: { appId: new Types.ObjectId(appId), chatId: '$chatId' },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $and: [{ $eq: ['$appId', '$$appId'] }, { $eq: ['$chatId', '$$chatId'] }]
                  }
                }
              },
              {
                $group: {
                  _id: null,
                  // totalPoints from chatItemResponse data
                  totalPointsFromResponse: {
                    $sum: { $ifNull: ['$data.totalPoints', 0] }
                  }
                }
              }
            ],
            as: 'chatItemResponsesData'
          }
        },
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
            messageCount: { $ifNull: [{ $arrayElemAt: ['$chatItemsData.messageCount', 0] }, 0] },
            // Use feedback counts from Chat table (redundant fields)
            userGoodFeedbackCount: {
              $ifNull: [{ $arrayElemAt: ['$chatItemsData.goodFeedback', 0] }, 0]
            },
            userBadFeedbackCount: {
              $ifNull: [{ $arrayElemAt: ['$chatItemsData.badFeedback', 0] }, 0]
            },
            customFeedbacksCount: {
              $ifNull: [{ $arrayElemAt: ['$chatItemsData.customFeedback', 0] }, 0]
            },
            markCount: { $ifNull: [{ $arrayElemAt: ['$chatItemsData.adminMark', 0] }, 0] },
            correctionCount: {
              $ifNull: [{ $arrayElemAt: ['$chatItemsData.correctedCount', 0] }, 0]
            },
            averageResponseTime: {
              $cond: [
                {
                  $gt: [{ $ifNull: [{ $arrayElemAt: ['$chatItemsData.aiMessageCount', 0] }, 0] }, 0]
                },
                {
                  $divide: [
                    { $ifNull: [{ $arrayElemAt: ['$chatItemsData.totalResponseTime', 0] }, 0] },
                    { $ifNull: [{ $arrayElemAt: ['$chatItemsData.aiMessageCount', 0] }, 1] }
                  ]
                },
                0
              ]
            },
            errorCount: { $ifNull: ['$errorCount', 0] },
            totalPoints: {
              $add: [
                { $ifNull: [{ $arrayElemAt: ['$chatItemsData.totalPointsFromChatItem', 0] }, 0] },
                {
                  $ifNull: [
                    { $arrayElemAt: ['$chatItemResponsesData.totalPointsFromResponse', 0] },
                    0
                  ]
                }
              ]
            },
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
            messageCount: 1,
            userGoodFeedbackCount: 1,
            userBadFeedbackCount: 1,
            customFeedbacksCount: 1,
            markCount: 1,
            correctionCount: 1,
            averageResponseTime: 1,
            errorCount: 1,
            totalPoints: 1,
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

  const list = listResult;

  const listWithRegion = list.map((item) => {
    const ip = item.region;
    const region = getLocationFromIp(ip, getLocale(req));

    return {
      ...item,
      originIp: ip,
      region: region || ip
    };
  });

  // 获取有 tmbId 的人员，online/api 场景 tmbId = 聊天用户，
  // 外链渠道（企微/飞书/分享等）tmbId = 发布者，后续按 outLinkUid 修正
  const listWithSourceMember = await addSourceMember({ list: listWithRegion });
  // addSourceMember 会丢弃匹配不到 MongoTeamMember 的记录，这里用 Map 兜底，避免日志静默丢失
  const sourceMemberMap = new Map(listWithSourceMember.map((m) => [String(m._id), m]));

  // 免密登录关闭的分享渠道：outLinkUid 为登录用户的 tmbId，解析成员信息覆盖 sourceMember。
  // 仅对 share 渠道生效，不影响企微/飞书等其他外链渠道的显示
  const shareItemsWithOutLinkUid = listWithRegion.filter(
    (item) => item.source === 'share' && item.outLinkUid
  );
  const outLinkMemberMap = new Map<string, { name: string; avatar: string; status: string }>();
  if (shareItemsWithOutLinkUid.length) {
    const candidateTmbIds = shareItemsWithOutLinkUid
      .filter((item) => Types.ObjectId.isValid(item.outLinkUid))
      .map((item) => new Types.ObjectId(item.outLinkUid));
    if (candidateTmbIds.length) {
      // share 用户可能在不同团队，不限制 teamId
      const members = (await MongoTeamMember.find(
        { _id: { $in: candidateTmbIds } },
        '_id name avatar status'
      ).lean()) as unknown as {
        _id: Types.ObjectId;
        name: string;
        avatar: string;
        status: string;
      }[];
      for (const m of members) {
        outLinkMemberMap.set(String(m._id), {
          name: m.name,
          avatar: m.avatar,
          status: m.status
        });
      }
    }
  }

  // 遍历全部记录（含 member 已删除的），保持 updateTime 排序，member 缺失时前端回退显示 outLinkUid/'-'
  const finalList = listWithRegion.map((item) => {
    const result = sourceMemberMap.get(String(item._id)) || { ...item, sourceMember: undefined };

    // share 渠道：
    // - 查到真实聊天用户 → 用其 sourceMember 覆盖发布者信息
    // - 查不到（shareChat-xxx 匿名或成员已删除）→ 清除发布者 sourceMember，前端回退显示 outLinkUid
    if (item.source === 'share' && item.outLinkUid) {
      const member = outLinkMemberMap.get(String(item.outLinkUid));
      if (member) return { ...result, sourceMember: member };
      return { ...result, sourceMember: undefined };
    }
    return result;
  });

  return GetAppChatLogsResponseSchema.parse({
    list: finalList,
    total
  });
}

export default NextAPI(handler);
