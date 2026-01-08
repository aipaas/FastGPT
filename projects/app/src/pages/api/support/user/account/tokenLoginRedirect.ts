import type { NextApiRequest, NextApiResponse } from 'next';
import { setCookie } from '@fastgpt/service/support/permission/controller';

/**
 * Token登录并重定向接口
 *
 * 用法:
 * GET /api/support/user/account/tokenLoginRedirect?token=YOUR_TOKEN&redirect=/chat?pane=ra&appId=xxx
 *
 * 功能:
 * 1. 接收token参数
 * 2. 设置fastgpt_token cookie
 * 3. 重定向到指定URL
 *
 * 示例:
 * https://10.57.2.157:19443/api/support/user/account/tokenLoginRedirect?token=695b3c8aafa138c1b8c77ff2:foimwkhLdZw066WJUP3Ol5LHpfViNavd&redirect=/chat?pane=ra&appId=695b9b147778944cea0779f2
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { token, redirect = '/dashboard/apps' } = req.query;

    // 验证token参数
    if (!token || typeof token !== 'string') {
      return res.status(400).json({
        error: 'Missing or invalid token parameter'
      });
    }

    // 验证redirect参数
    const redirectUrl = typeof redirect === 'string' ? redirect : '/dashboard/apps';

    // 设置fastgpt_token cookie
    setCookie(res, token);

    // 重定向到目标URL
    res.redirect(302, redirectUrl);
  } catch (error: any) {
    console.error('Token login redirect error:', error);
    res.status(500).json({
      error: error.message || 'Internal server error'
    });
  }
}
