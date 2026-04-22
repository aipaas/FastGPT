import type { ApiRequestProps } from '@fastgpt/service/type/next';
import type { ApiResponseType } from '@fastgpt/service/type/next';
import { NextAPI } from '@/service/middleware/entry';
import { adminCert } from '@/service/support/permission/adminCert';
import type { WorkflowTemplateBasicType } from '@fastgpt/global/core/workflow/type';
import { getNanoid } from '@fastgpt/global/common/string/tools';
import { MongoAppTemplate } from '@fastgpt/service/core/app/templates/templateSchema';
import { MongoApp } from '@fastgpt/service/core/app/schema';
import { MongoOutLink } from '@fastgpt/service/support/outLink/schema';
import { addAuditLog } from '@fastgpt/service/support/user/audit/util';
import { AdminAuditEventEnum } from '@fastgpt/global/global/support/user/audit/constants';
import { getUserDetail } from '@fastgpt/service/support/user/controller';
import { getS3AvatarSource } from '@fastgpt/service/common/s3/sources/avatar';
import { mongoSessionRun } from '@fastgpt/service/common/mongo/sessionRun';
import { AppToolSourceEnum } from '@fastgpt/global/core/app/tool/constants';
import { MongoUser } from '@fastgpt/service/support/user/schema';
import { MongoTeamMember } from '@fastgpt/service/support/user/team/teamMemberSchema';
import { AppTypeEnum } from '@fastgpt/global/core/app/constants';
import { findAppAndAllChildren, deleteAppsImmediate } from '@fastgpt/service/core/app/controller';
import { addAppDeleteJob } from '@fastgpt/service/core/app/delete';
import { getNanoid } from '@fastgpt/global/common/string/tools';
import type { AppSchema } from '@fastgpt/global/core/app/type';

export type createWithExperienceQuery = {};

export type createWithExperienceBody = {
  name: string;
  intro: string;
  avatar: string;
  tags: string[];
  type: string;
  isActive?: boolean;
  contributor?: string;
  userGuide?: {
    type: 'markdown' | 'link';
    content: string;
  };
  workflow: WorkflowTemplateBasicType;
  isFeatured: true;
};

export type createWithExperienceResponse = {
  templateId: string;
  shareId: string;
};

async function handler(
  req: ApiRequestProps<createWithExperienceBody, createWithExperienceQuery>,
  res: ApiResponseType<any>
): Promise<createWithExperienceResponse> {
  const authResult = await adminCert({ req, authToken: true });
  const { name, intro, avatar, tags, type, isActive, contributor, userGuide, workflow } = req.body;

  const templateId = `${AppToolSourceEnum.commercial}-${getNanoid(12)}`;
  let experienceAppId: string | null = null;
  let experienceShareId: string | null = null;

  try {
    const result = await mongoSessionRun(async (session) => {
      // Step 1: 保存 AppTemplate
      await MongoAppTemplate.create(
        [
          {
            templateId,
            name,
            intro,
            avatar,
            tags,
            type,
            isActive,
            contributor,
            userGuide,
            workflow,
            isFeatured: true,
            experienceShareId: null,
            experienceAppId: null
          }
        ],
        { session }
      );

      // Step 2: 获取 root 用户的 teamId 和 tmbId
      const rootUser = await MongoUser.findOne({ username: 'root' }).lean();
      if (!rootUser) {
        throw new Error('Root user not found');
      }

      const rootTmb = await MongoTeamMember.findOne({ userId: rootUser._id }).lean();
      if (!rootTmb) {
        throw new Error('Root team member not found');
      }

      const rootTeamId = String(rootTmb.teamId);
      const rootTmbId = String(rootTmb._id);

      // Step 3: 创建体验应用
      const appData = {
        name: `${name} (体验)`,
        intro: intro || '',
        avatar,
        type: type as AppTypeEnum,
        modules: workflow.nodes || [],
        edges: workflow.edges || [],
        chatConfig: workflow.chatConfig || {},
        teamId: rootTeamId,
        tmbId: rootTmbId,
        templateId,
        isAdminTemplateApp: true,
        version: 'v2' as const
      };

      const [app] = await MongoApp.create([appData], { session });
      experienceAppId = String(app._id);

      // Step 4: 创建体验外链
      const shareId = getNanoid(24);
      await MongoOutLink.create(
        [
          {
            shareId,
            teamId: rootTeamId,
            tmbId: rootTmbId,
            appId: experienceAppId,
            name: name,
            type: 'share',
            showCite: false,
            canDownloadSource: false,
            showFullText: false,
            showRunningStatus: true,
            allowAnonymous: false,
            limit: {
              maxUsagePoints: -1,
              QPM: 100,
              hookUrl: ''
            }
          }
        ],
        { session }
      );
      experienceShareId = shareId;

      // Step 5: 更新 AppTemplate，回写 experienceShareId 和 experienceAppId
      await MongoAppTemplate.updateOne(
        { templateId },
        { $set: { experienceShareId, experienceAppId } },
        { session }
      );

      await getS3AvatarSource().refreshAvatar(avatar, undefined, session);

      return { templateId, shareId };
    });

    // 添加审计日志
    const userDetail = await getUserDetail({ tmbId: authResult.tmbId });
    (async () => {
      addAuditLog({
        tmbId: authResult.tmbId,
        teamId: userDetail.team.teamId,
        event: AdminAuditEventEnum.ADMIN_CREATE_APP_TEMPLATE,
        params: {
          name: userDetail.username,
          templateName: name
        }
      });
    })();

    return result;
  } catch (error) {
    // 错误回滚
    console.error('Create template with experience failed:', error);

    // 如果已创建应用，进行软删除
    if (experienceAppId) {
      try {
        // 软删除应用
        await MongoApp.updateOne(
          { _id: experienceAppId },
          { $set: { deleteTime: new Date() } }
        );

        // 立即停止后台任务
        const rootUser = await MongoUser.findOne({ username: 'root' }).lean();
        if (rootUser) {
          const rootTmb = await MongoTeamMember.findOne({ userId: rootUser._id }).lean();
          if (rootTmb) {
            await deleteAppsImmediate({
              teamId: String(rootTmb.teamId),
              appIds: [experienceAppId]
            });

            // 添加到删除队列
            await addAppDeleteJob({
              teamId: String(rootTmb.teamId),
              appId: experienceAppId
            });
          }
        }
      } catch (cleanupError) {
        console.error('Cleanup failed:', cleanupError);
      }
    }

    // 删除外链
    if (experienceShareId) {
      try {
        await MongoOutLink.deleteOne({ shareId: experienceShareId });
      } catch (cleanupError) {
        console.error('OutLink cleanup failed:', cleanupError);
      }
    }

    // 删除模板
    try {
      await MongoAppTemplate.deleteOne({ templateId });
    } catch (cleanupError) {
      console.error('Template cleanup failed:', cleanupError);
    }

    throw error;
  }
}

export default NextAPI(handler);
