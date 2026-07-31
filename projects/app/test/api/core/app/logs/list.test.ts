import { describe, expect, it, beforeEach } from 'vitest';
import * as listApi from '@/pages/api/core/app/logs/list';
import { MongoApp } from '@fastgpt/service/core/app/schema';
import { MongoChat } from '@fastgpt/service/core/chat/chatSchema';
import { MongoChatItem } from '@fastgpt/service/core/chat/chatItemSchema';
import { AppTypeEnum } from '@fastgpt/global/core/app/constants';
import { MongoTeamMember } from '@fastgpt/service/support/user/team/teamMemberSchema';
import { MongoTeam } from '@fastgpt/service/support/user/team/teamSchema';
import { MongoUser } from '@fastgpt/service/support/user/schema';
import { TeamMemberRoleEnum } from '@fastgpt/global/support/user/team/constant';
import { Call } from '@test/utils/request';
import type {
  getAppChatLogsBody,
  getAppChatLogsResponseType
} from '@fastgpt/global/openapi/core/app/log/api';
import { ChatRoleEnum } from '@fastgpt/global/core/chat/constants';
import { FlowNodeTypeEnum } from '@fastgpt/global/core/workflow/node/constant';

describe('logs list API - errorFilter', () => {
  let testAppId: string;
  let testTeamId: string;
  let testTmbId: string;
  let testUserId: string;
  let authUser: any;

  beforeEach(async () => {
    // Create test user
    const user = await MongoUser.create({
      username: 'test-user-logs-list',
      password: 'test-password'
    });
    testUserId = String(user._id);

    // Create test team
    const team = await MongoTeam.create({
      name: 'Test Team Logs List',
      ownerId: user._id,
      avatar: 'test-avatar',
      createTime: new Date(),
      balance: 0,
      teamDomain: 'test-domain-logs-list'
    });
    testTeamId = String(team._id);

    // Create team member
    const teamMember = await MongoTeamMember.create({
      teamId: team._id,
      userId: user._id,
      name: 'Test Member Logs List',
      role: TeamMemberRoleEnum.owner,
      status: 'active',
      createTime: new Date(),
      defaultTeam: true
    });
    testTmbId = String(teamMember._id);

    // Create a test app
    const app = await MongoApp.create({
      name: 'Test App Logs List',
      type: AppTypeEnum.simple,
      teamId: team._id,
      tmbId: teamMember._id,
      avatar: 'test-avatar',
      intro: 'Test intro'
    });
    testAppId = String(app._id);

    authUser = {
      userId: testUserId,
      teamId: testTeamId,
      tmbId: testTmbId,
      isRoot: false
    };
  });

  it('should return all chats when errorFilter is not set', async () => {
    const now = new Date();

    // Create chats - some with errors, some without
    const chat1 = await MongoChat.create({
      chatId: 'chat-all-1',
      appId: testAppId,
      teamId: testTeamId,
      tmbId: testTmbId,
      source: 'online',
      updateTime: now,
      title: 'Chat without error',
      errorCount: 0
    });

    const chat2 = await MongoChat.create({
      chatId: 'chat-all-2',
      appId: testAppId,
      teamId: testTeamId,
      tmbId: testTmbId,
      source: 'online',
      updateTime: now,
      title: 'Chat with error',
      errorCount: 1
    });

    // Create chat items - one with error
    await MongoChatItem.create([
      {
        chatId: 'chat-all-1',
        teamId: testTeamId,
        tmbId: testTmbId,
        appId: testAppId,
        obj: ChatRoleEnum.AI,
        value: [{ text: { content: 'Normal response' } }],
        responseData: []
      },
      {
        chatId: 'chat-all-2',
        teamId: testTeamId,
        tmbId: testTmbId,
        appId: testAppId,
        obj: ChatRoleEnum.AI,
        value: [{ text: { content: 'Error response' } }],
        responseData: [
          {
            nodeId: 'node-1',
            moduleType: FlowNodeTypeEnum.chatNode,
            moduleName: 'Chat',
            runningTime: 1.0,
            errorText: 'API rate limit exceeded'
          }
        ]
      }
    ]);

    const dateStart = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const dateEnd = new Date(now.getTime() + 1000).toISOString();

    const res = await Call<getAppChatLogsBody, {}, getAppChatLogsResponseType>(listApi.default, {
      auth: authUser,
      cookies: {
        NEXT_LOCALE: 'zh-CN'
      },
      body: {
        appId: testAppId,
        dateStart,
        dateEnd
      }
    });

    expect(res.code).toBe(200);
    expect(res.data.total).toBe(2);
    expect(res.data.list).toHaveLength(2);
  });

  it('should return only chats with errors when errorFilter is has_error', async () => {
    const now = new Date();

    // Create chats
    await MongoChat.create([
      {
        chatId: 'chat-error-filter-1',
        appId: testAppId,
        teamId: testTeamId,
        tmbId: testTmbId,
        source: 'online',
        updateTime: now,
        title: 'Chat without error',
        errorCount: 0
      },
      {
        chatId: 'chat-error-filter-2',
        appId: testAppId,
        teamId: testTeamId,
        tmbId: testTmbId,
        source: 'online',
        updateTime: now,
        title: 'Chat with error',
        errorCount: 1
      },
      {
        chatId: 'chat-error-filter-3',
        appId: testAppId,
        teamId: testTeamId,
        tmbId: testTmbId,
        source: 'online',
        updateTime: now,
        title: 'Another chat without error',
        errorCount: 0
      }
    ]);

    // Create chat items
    await MongoChatItem.create([
      {
        chatId: 'chat-error-filter-1',
        teamId: testTeamId,
        tmbId: testTmbId,
        appId: testAppId,
        obj: ChatRoleEnum.AI,
        value: [{ text: { content: 'Normal response' } }],
        responseData: []
      },
      {
        chatId: 'chat-error-filter-2',
        teamId: testTeamId,
        tmbId: testTmbId,
        appId: testAppId,
        obj: ChatRoleEnum.AI,
        value: [{ text: { content: 'Error response' } }],
        responseData: [
          {
            nodeId: 'node-1',
            moduleType: FlowNodeTypeEnum.chatNode,
            moduleName: 'Chat',
            runningTime: 1.0,
            errorText: 'API rate limit exceeded'
          }
        ]
      },
      {
        chatId: 'chat-error-filter-3',
        teamId: testTeamId,
        tmbId: testTmbId,
        appId: testAppId,
        obj: ChatRoleEnum.AI,
        value: [{ text: { content: 'Another normal response' } }],
        responseData: []
      }
    ]);

    const dateStart = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const dateEnd = new Date(now.getTime() + 1000).toISOString();

    const res = await Call<getAppChatLogsBody, {}, getAppChatLogsResponseType>(listApi.default, {
      auth: authUser,
      cookies: {
        NEXT_LOCALE: 'zh-CN'
      },
      body: {
        appId: testAppId,
        dateStart,
        dateEnd,
        errorFilter: 'has_error'
      }
    });

    expect(res.code).toBe(200);
    expect(res.data.total).toBe(1);
    expect(res.data.list).toHaveLength(1);
    expect(res.data.list[0].chatId).toBe('chat-error-filter-2');
    expect(res.data.list[0].errorCount).toBeGreaterThan(0);
  });

  it('should return correct total count with errorFilter pagination', async () => {
    const now = new Date();

    // Create multiple chats with errors
    const chatsWithErrors = [];
    const chatsWithoutErrors = [];

    for (let i = 0; i < 5; i++) {
      chatsWithErrors.push({
        chatId: `chat-pagination-error-${i}`,
        appId: testAppId,
        teamId: testTeamId,
        tmbId: testTmbId,
        source: 'online',
        updateTime: new Date(now.getTime() - i * 1000),
        title: `Chat with error ${i}`,
        errorCount: 1
      });
    }

    for (let i = 0; i < 10; i++) {
      chatsWithoutErrors.push({
        chatId: `chat-pagination-normal-${i}`,
        appId: testAppId,
        teamId: testTeamId,
        tmbId: testTmbId,
        source: 'online',
        updateTime: new Date(now.getTime() - (i + 5) * 1000),
        title: `Chat without error ${i}`,
        errorCount: 0
      });
    }

    await MongoChat.create([...chatsWithErrors, ...chatsWithoutErrors]);

    // Create chat items
    const errorChatItems = chatsWithErrors.map((chat) => ({
      chatId: chat.chatId,
      teamId: testTeamId,
      tmbId: testTmbId,
      appId: testAppId,
      obj: ChatRoleEnum.AI,
      value: [{ text: { content: 'Error response' } }],
      responseData: [
        {
          nodeId: 'node-1',
          moduleType: FlowNodeTypeEnum.chatNode,
          moduleName: 'Chat',
          runningTime: 1.0,
          errorText: 'Error occurred'
        }
      ]
    }));

    const normalChatItems = chatsWithoutErrors.map((chat) => ({
      chatId: chat.chatId,
      teamId: testTeamId,
      tmbId: testTmbId,
      appId: testAppId,
      obj: ChatRoleEnum.AI,
      value: [{ text: { content: 'Normal response' } }],
      responseData: []
    }));

    await MongoChatItem.create([...errorChatItems, ...normalChatItems]);

    const dateStart = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const dateEnd = new Date(now.getTime() + 1000).toISOString();

    // Request first page with errorFilter
    const res = await Call<getAppChatLogsBody, {}, getAppChatLogsResponseType>(listApi.default, {
      auth: authUser,
      cookies: {
        NEXT_LOCALE: 'zh-CN'
      },
      body: {
        appId: testAppId,
        dateStart,
        dateEnd,
        errorFilter: 'has_error',
        pageSize: 3
      }
    });

    expect(res.code).toBe(200);
    expect(res.data.total).toBe(5); // Total chats with errors
    expect(res.data.list).toHaveLength(3); // First page
    res.data.list.forEach((item) => {
      expect(item.errorCount).toBeGreaterThan(0);
    });
  });

  it('should filter by both user and errorFilter', async () => {
    const now = new Date();

    // Create another team member
    const user2 = await MongoUser.create({
      username: 'test-user-2',
      password: 'test-password'
    });
    const teamMember2 = await MongoTeamMember.create({
      teamId: testTeamId,
      userId: user2._id,
      name: 'Test Member 2',
      role: TeamMemberRoleEnum.owner,
      status: 'active',
      createTime: new Date(),
      defaultTeam: false
    });

    // Create chats for different users
    await MongoChat.create([
      // User 1 with error
      {
        chatId: 'chat-user-error-1',
        appId: testAppId,
        teamId: testTeamId,
        tmbId: testTmbId,
        source: 'online',
        updateTime: now,
        title: 'User 1 with error',
        errorCount: 1
      },
      // User 1 without error
      {
        chatId: 'chat-user-error-2',
        appId: testAppId,
        teamId: testTeamId,
        tmbId: testTmbId,
        source: 'online',
        updateTime: now,
        title: 'User 1 without error',
        errorCount: 0
      },
      // User 2 with error
      {
        chatId: 'chat-user-error-3',
        appId: testAppId,
        teamId: testTeamId,
        tmbId: teamMember2._id,
        source: 'online',
        updateTime: now,
        title: 'User 2 with error',
        errorCount: 1
      }
    ]);

    // Create chat items
    await MongoChatItem.create([
      {
        chatId: 'chat-user-error-1',
        teamId: testTeamId,
        tmbId: testTmbId,
        appId: testAppId,
        obj: ChatRoleEnum.AI,
        value: [{ text: { content: 'Error' } }],
        responseData: [
          {
            nodeId: 'node-1',
            moduleType: FlowNodeTypeEnum.chatNode,
            moduleName: 'Chat',
            runningTime: 1.0,
            errorText: 'Error'
          }
        ]
      },
      {
        chatId: 'chat-user-error-2',
        teamId: testTeamId,
        tmbId: testTmbId,
        appId: testAppId,
        obj: ChatRoleEnum.AI,
        value: [{ text: { content: 'Normal' } }],
        responseData: []
      },
      {
        chatId: 'chat-user-error-3',
        teamId: testTeamId,
        tmbId: teamMember2._id,
        appId: testAppId,
        obj: ChatRoleEnum.AI,
        value: [{ text: { content: 'Error' } }],
        responseData: [
          {
            nodeId: 'node-1',
            moduleType: FlowNodeTypeEnum.chatNode,
            moduleName: 'Chat',
            runningTime: 1.0,
            errorText: 'Error'
          }
        ]
      }
    ]);

    const dateStart = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const dateEnd = new Date(now.getTime() + 1000).toISOString();

    // Filter by user 1 AND has_error
    const res = await Call<getAppChatLogsBody, {}, getAppChatLogsResponseType>(listApi.default, {
      auth: authUser,
      cookies: {
        NEXT_LOCALE: 'zh-CN'
      },
      body: {
        appId: testAppId,
        dateStart,
        dateEnd,
        tmbIds: [testTmbId],
        errorFilter: 'has_error'
      }
    });

    expect(res.code).toBe(200);
    expect(res.data.total).toBe(1);
    expect(res.data.list).toHaveLength(1);
    expect(res.data.list[0].chatId).toBe('chat-user-error-1');
  });

  it('should match share records when filtering by member tmbId and resolve sourceMember', async () => {
    const now = new Date();

    // 免密登录关闭场景：分享用户属于另一个团队，outLinkUid 为其 tmbId
    const shareUser = await MongoUser.create({
      username: 'list-share-user',
      password: 'test-password'
    });
    const shareTeam = await MongoTeam.create({
      name: 'List Share Team',
      ownerId: shareUser._id,
      avatar: 'test-avatar',
      createTime: new Date(),
      balance: 0,
      teamDomain: 'list-share-team-logs'
    });
    const shareMember = await MongoTeamMember.create({
      teamId: shareTeam._id,
      userId: shareUser._id,
      name: 'List Share User',
      role: TeamMemberRoleEnum.owner,
      status: 'active',
      createTime: new Date(),
      defaultTeam: true
    });

    await MongoChat.create([
      {
        chatId: 'chat-share-member-1',
        appId: testAppId,
        teamId: testTeamId,
        tmbId: testTmbId, // 发布者
        outLinkUid: String(shareMember._id), // 登录用户 tmbId
        source: 'share',
        updateTime: now,
        title: 'Share by member'
      },
      {
        chatId: 'chat-share-anon-1',
        appId: testAppId,
        teamId: testTeamId,
        tmbId: testTmbId,
        outLinkUid: 'shareChat-anon-1',
        source: 'share',
        updateTime: now,
        title: 'Share anonymous'
      }
    ]);

    const dateStart = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const dateEnd = new Date(now.getTime() + 1000).toISOString();

    // 按分享用户 tmbId 筛选：团队成员筛选需额外命中 share 记录的 outLinkUid
    const res = await Call<getAppChatLogsBody, {}, getAppChatLogsResponseType>(listApi.default, {
      auth: authUser,
      cookies: {
        NEXT_LOCALE: 'zh-CN'
      },
      body: {
        appId: testAppId,
        dateStart,
        dateEnd,
        tmbIds: [String(shareMember._id)]
      }
    });

    expect(res.code).toBe(200);
    expect(res.data.total).toBe(1);
    expect(res.data.list[0].chatId).toBe('chat-share-member-1');
    // outLinkUid 解析为登录用户名（而非发布者或原始 ID）
    expect(res.data.list[0].sourceMember?.name).toBe('List Share User');
  });

  it('should keep chat records whose team member has been deleted', async () => {
    const now = new Date();
    // 不存在的成员 tmbId（MongoTeamMember 中查不到，addSourceMember 会丢弃）
    const deletedMemberId = '5f6b7c8d9e0f1234567890ab';

    await MongoChat.create({
      chatId: 'chat-deleted-member-1',
      appId: testAppId,
      teamId: testTeamId,
      tmbId: deletedMemberId,
      source: 'online',
      updateTime: now,
      title: 'Deleted member chat'
    });

    const dateStart = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const dateEnd = new Date(now.getTime() + 1000).toISOString();

    const res = await Call<getAppChatLogsBody, {}, getAppChatLogsResponseType>(listApi.default, {
      auth: authUser,
      cookies: {
        NEXT_LOCALE: 'zh-CN'
      },
      body: {
        appId: testAppId,
        dateStart,
        dateEnd
      }
    });

    // member 已删除的记录不应从日志列表静默丢失
    expect(res.code).toBe(200);
    expect(res.data.total).toBe(1);
    expect(res.data.list).toHaveLength(1);
    expect(res.data.list[0].chatId).toBe('chat-deleted-member-1');
    // 无成员信息，sourceMember 为空，前端回退显示 '-'
    expect(res.data.list[0].sourceMember).toBeUndefined();
  });
});
