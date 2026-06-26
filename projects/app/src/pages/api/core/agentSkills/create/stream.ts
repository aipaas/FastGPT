import type { ApiRequestProps, ApiResponseType } from '@fastgpt/service/type/next';
import { NextAPI } from '@/service/middleware/entry';
import { authUserPer } from '@fastgpt/service/support/permission/user/auth';
import { mongoSessionRun } from '@fastgpt/service/common/mongo/sessionRun';
import {
  createSkill,
  updateCurrentStorage,
  updateParentFoldersUpdateTime
} from '@fastgpt/service/core/agentSkills/controller';
import { buildSkillMd, generateSkillMd } from '@fastgpt/service/core/agentSkills/skillMdBuilder';
import { createSkillPackage } from '@fastgpt/service/core/agentSkills/zipBuilder';
import { uploadSkillPackage } from '@fastgpt/service/core/agentSkills/storage';
import { createVersion } from '@fastgpt/service/core/agentSkills/version/controller';
import type { CreateSkillBody } from '@fastgpt/global/core/agentSkills/api';
import {
  AgentSkillCategoryEnum,
  AgentSkillTypeEnum
} from '@fastgpt/global/core/agentSkills/constants';
import { authSkill } from '@fastgpt/service/support/permission/agentSkill/auth';
import {
  WritePermissionVal,
  PerResourceTypeEnum,
  OwnerRoleVal
} from '@fastgpt/global/support/permission/constant';
import { TeamSkillCreatePermissionVal } from '@fastgpt/global/support/permission/user/constant';
import { MongoResourcePermission } from '@fastgpt/service/support/permission/schema';
import { addAuditLog, getI18nSkillType } from '@fastgpt/service/support/user/audit/util';
import { AuditEventEnum } from '@fastgpt/global/support/user/audit/constants';
import { formatModelChars2Points } from '@fastgpt/service/support/wallet/usage/utils';
import { createUsage } from '@fastgpt/service/support/wallet/usage/controller';
import { UsageSourceEnum } from '@fastgpt/global/support/wallet/usage/constants';
import { i18nT } from '@fastgpt/global/common/i18n/utils';
import { getLogger, LogCategories } from '@fastgpt/service/common/logger';
import { getS3AvatarSource } from '@fastgpt/service/common/s3/sources/avatar';
import { SkillErrEnum } from '@fastgpt/global/common/error/code/agentSkill';
import { responseWrite, sseErrRes } from '@fastgpt/service/common/response';
import { SseResponseEventEnum } from '@fastgpt/global/core/workflow/runtime/constants';

const logger = getLogger(LogCategories.MODULE.AGENT_SKILLS.CREATION);

type SkillCreationPhase = 'validating' | 'generating' | 'packaging' | 'saving';

function emitProgress(
  res: ApiResponseType,
  phase: SkillCreationPhase,
  progress: number,
  preview?: string
) {
  responseWrite({
    res,
    event: SseResponseEventEnum.skillProgress,
    data: JSON.stringify({ phase, progress, ...(preview !== undefined && { preview }) })
  });
}

function emitDone(res: ApiResponseType, skillId: string) {
  responseWrite({
    res,
    event: SseResponseEventEnum.skillDone,
    data: JSON.stringify({ skillId })
  });
}

async function handler(req: ApiRequestProps<CreateSkillBody>, res: ApiResponseType) {
  try {
    const {
      parentId,
      name,
      description,
      requirements,
      modelId,
      category = [],
      config = {},
      avatar
    } = req.body;

    res.setHeader('Content-Type', 'text/event-stream;charset=utf-8');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('Cache-Control', 'no-cache, no-transform');

    // Phase 1: Auth & validation
    emitProgress(res, 'validating', 5);

    const { teamId, tmbId, userId } = parentId
      ? await authSkill({
          req,
          skillId: parentId,
          per: WritePermissionVal,
          authToken: true,
          authApiKey: true
        })
      : await authUserPer({
          req,
          authToken: true,
          authApiKey: true,
          per: TeamSkillCreatePermissionVal
        });

    if (!name || typeof name !== 'string' || name.trim().length === 0) {
      sseErrRes(res, SkillErrEnum.invalidSkillName);
      return res.end();
    }
    if (name.length > 50) {
      sseErrRes(res, SkillErrEnum.skillNameTooLong);
      return res.end();
    }
    if (description && description.length > 500) {
      sseErrRes(res, SkillErrEnum.invalidDescription);
      return res.end();
    }
    if (requirements && !modelId) {
      sseErrRes(res, SkillErrEnum.missingModel);
      return res.end();
    }
    if (requirements && requirements.length > 8000) {
      sseErrRes(res, SkillErrEnum.requirementsTooLong);
      return res.end();
    }

    const validCategories = Object.values(AgentSkillCategoryEnum) as string[];
    if (category.length > 0 && category.some((c) => !validCategories.includes(c))) {
      sseErrRes(res, SkillErrEnum.invalidCategory);
      return res.end();
    }
    if (config && JSON.stringify(config).length > 50_000) {
      sseErrRes(res, SkillErrEnum.invalidConfig);
      return res.end();
    }

    emitProgress(res, 'validating', 10);

    // Phase 2: Generate SKILL.md
    let skillMd: string;

    if (requirements && modelId) {
      emitProgress(res, 'generating', 15);

      const [generatedSkillMd, usage] = await generateSkillMd({
        name: name.trim(),
        description: description?.trim() || '',
        requirements: requirements.trim(),
        modelId
      });

      skillMd = generatedSkillMd;

      emitProgress(res, 'generating', 55, skillMd.slice(0, 500));

      const { totalPoints } = formatModelChars2Points({
        modelId,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens
      });

      createUsage({
        teamId,
        tmbId,
        appName: i18nT('common:support.wallet.usage.Assist Generate Skill'),
        totalPoints,
        source: UsageSourceEnum.assist_generate_skill,
        list: [
          {
            moduleName: i18nT('common:support.wallet.usage.Assist Generate Skill'),
            amount: totalPoints,
            modelId: modelId,
            inputTokens: usage.inputTokens,
            outputTokens: usage.outputTokens
          }
        ]
      });
    } else {
      skillMd = buildSkillMd({
        name: name.trim(),
        description: description?.trim() || ''
      });
      emitProgress(res, 'generating', 55);
    }

    // Phase 3: Package ZIP
    emitProgress(res, 'packaging', 65);
    const zipBuffer = await createSkillPackage({ name: name.trim(), skillMd });
    emitProgress(res, 'packaging', 75);

    // Phase 4: Save to DB & upload to S3
    emitProgress(res, 'saving', 80);

    const skillId = await mongoSessionRun(async (session) => {
      const newSkillId = await createSkill(
        {
          parentId: parentId || null,
          name: name.trim(),
          description: description?.trim() || '',
          author: userId || '',
          category: category.length > 0 ? category : [AgentSkillCategoryEnum.other],
          config,
          avatar,
          teamId,
          tmbId
        },
        session
      );

      const storageInfo = await uploadSkillPackage({
        teamId,
        skillId: newSkillId,
        version: 0,
        zipBuffer
      });

      await updateCurrentStorage(newSkillId, storageInfo, session);

      await createVersion(
        {
          skillId: newSkillId,
          tmbId,
          version: 0,
          versionName: 'Initial creation',
          storage: storageInfo
        },
        session
      );

      await MongoResourcePermission.insertOne(
        {
          teamId,
          tmbId,
          resourceId: newSkillId,
          permission: OwnerRoleVal,
          resourceType: PerResourceTypeEnum.agentSkill
        },
        { session }
      );

      await getS3AvatarSource().refreshAvatar(avatar, undefined, session);

      await updateParentFoldersUpdateTime({ parentId, session });

      return newSkillId;
    });

    // Audit log (fire-and-forget)
    (async () => {
      addAuditLog({
        tmbId,
        teamId,
        event: AuditEventEnum.CREATE_SKILL,
        params: { skillName: name.trim(), skillType: getI18nSkillType(AgentSkillTypeEnum.skill) }
      });
    })();

    // Done
    emitProgress(res, 'saving', 95);
    emitDone(res, skillId);
  } catch (error: any) {
    logger.error('Create skill stream error', { error });
    sseErrRes(res, error);
  }
  res.end();
}

export default NextAPI(handler);
