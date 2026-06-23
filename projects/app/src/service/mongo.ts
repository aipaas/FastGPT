import { MongoUser } from '@fastgpt/service/support/user/schema';
import { hashStr } from '@fastgpt/global/common/string/tools';
import { createDefaultTeam } from '@fastgpt/service/support/user/team/controller';
import { exit } from 'process';
import { mongoSessionRun } from '@fastgpt/service/common/mongo/sessionRun';
import { getLogger, LogCategories } from '@fastgpt/service/common/logger';
import { addLog } from '@fastgpt/service/common/system/log';
import { MongoTeamMember } from '@fastgpt/service/support/user/team/teamMemberSchema';
import {
  TeamMemberRoleEnum,
  TeamMemberStatusEnum
} from '@fastgpt/global/support/user/team/constant';

const logger = getLogger(LogCategories.SYSTEM);

export async function initRootUser(retry = 3): Promise<any> {
  try {
    const rootUser = await MongoUser.findOne({
      username: 'root'
    });
    const psw = process.env.DEFAULT_ROOT_PSW || '123456';

    let rootId = rootUser?._id || '';

    await mongoSessionRun(async (session) => {
      // init root user
      if (rootUser) {
        // await rootUser.updateOne({
        //   password: hashStr(psw)
        // });
        logger.debug('root user already exists in database, using existing password');
      } else {
        const [{ _id }] = await MongoUser.create(
          [
            {
              username: 'root',
              password: hashStr(psw)
            }
          ],
          { session, ordered: true }
        );
        rootId = _id;
        logger.debug('root user created', { username: 'root' });
      }
      // init root team
      await createDefaultTeam({ userId: rootId, session });
    });

    logger.info('Root user initialized', {
      username: 'root',
      fromEnvPassword: !!process.env.DEFAULT_ROOT_PSW
    });
  } catch (error) {
    if (retry > 0) {
      logger.warn('Retrying root user initialization', { retryLeft: retry - 1 });
      return initRootUser(retry - 1);
    } else {
      logger.error('Root user initialization failed', { error });
      exit(1);
    }
  }
}

export async function initAgentUsers(retry = 5): Promise<void> {
  const agentUsernames = process.env.AGENT_USERS
    ? process.env.AGENT_USERS.split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : ['agent_user_1', 'agent_user_2', 'agent_user_3'];
  const psw = 'Agent@123';

  try {
    // Find root team
    const rootUser = await MongoUser.findOne({ username: 'root' });
    if (!rootUser) {
      throw new Error('root user not found');
    }
    const rootTmb = await MongoTeamMember.findOne({
      userId: rootUser._id,
      role: TeamMemberRoleEnum.owner
    });
    if (!rootTmb) {
      throw new Error('root team not found');
    }

    for (const username of agentUsernames) {
      try {
        const existingUser = await MongoUser.findOne({ username });
        if (existingUser) {
          addLog.debug(`agent user already exists: ${username}`);
          continue;
        }
        await mongoSessionRun(async (session) => {
          const [{ _id }] = await MongoUser.create([{ username, password: hashStr(psw) }], {
            session,
            ordered: true
          });
          await MongoTeamMember.create(
            [
              {
                teamId: rootTmb.teamId,
                userId: _id,
                name: username,
                role: TeamMemberRoleEnum.owner,
                status: TeamMemberStatusEnum.active,
                createTime: new Date()
              }
            ],
            { session }
          );
        });
        console.log(`agent user created: ${username}`);
      } catch (error) {
        addLog.error(`init agent user error: ${username}`, { error });
      }
    }
  } catch (error) {
    if (retry > 0) {
      addLog.warn('Agent user initialization retrying, root not ready', { retryLeft: retry - 1 });
      await new Promise((resolve) => setTimeout(resolve, 1000));
      return initAgentUsers(retry - 1);
    } else {
      addLog.error('init agent user error: root user or team not found after retries', { error });
    }
  }
}
