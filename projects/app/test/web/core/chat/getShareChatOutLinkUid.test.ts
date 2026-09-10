import { describe, it, expect } from 'vitest';
import { getShareChatOutLinkUid } from '@/web/core/chat/utils';

/**
 * 回归背景：登录态身份曾被写入 localUId（匿名访客身份槽位），
 * 导致匿名分享页刷新后重新生成 shareChat-xxx，已有对话鉴权失败
 * →「没有权限操作此对话记录」。
 */
describe('getShareChatOutLinkUid', () => {
  const anonymousUId = 'shareChat-1710000000000-anonymousX';
  const tmbId = '65f1a2b3c4d5e6f7a8b9c0d1';

  it('免密开启链接：即使浏览器已登录，仍使用匿名身份，不被 tmbId 覆盖', () => {
    expect(
      getShareChatOutLinkUid({
        allowAnonymous: true,
        loginUId: tmbId,
        localUId: anonymousUId
      })
    ).toBe(anonymousUId);
  });

  it('免密开启链接：匿名身份稳定，多次计算（模拟刷新）结果一致', () => {
    const params = { allowAnonymous: true, localUId: anonymousUId };
    expect(getShareChatOutLinkUid(params)).toBe(anonymousUId);
    expect(getShareChatOutLinkUid(params)).toBe(anonymousUId);
  });

  it('免密关闭链接：登录后使用登录用户 tmbId', () => {
    expect(
      getShareChatOutLinkUid({
        allowAnonymous: false,
        loginUId: tmbId,
        localUId: anonymousUId
      })
    ).toBe(tmbId);
  });

  it('免密关闭链接：未登录时不退化为匿名身份（由页面拦截，不发起分享鉴权）', () => {
    expect(
      getShareChatOutLinkUid({
        allowAnonymous: false,
        loginUId: '',
        localUId: anonymousUId
      })
    ).toBe('');
  });

  it('免密开启链接：匿名身份就绪前不回退到登录身份', () => {
    expect(
      getShareChatOutLinkUid({
        allowAnonymous: true,
        loginUId: tmbId,
        localUId: ''
      })
    ).toBe('');
  });

  it('allowAnonymous 未传时按匿名链接处理', () => {
    expect(
      getShareChatOutLinkUid({
        loginUId: tmbId,
        localUId: anonymousUId
      })
    ).toBe(anonymousUId);
  });

  it('authToken 优先级最高（外部鉴权链接）', () => {
    expect(
      getShareChatOutLinkUid({
        authToken: 'external-token',
        customUid: 'custom-uid',
        allowAnonymous: false,
        loginUId: tmbId,
        localUId: anonymousUId
      })
    ).toBe('external-token');
  });

  it('customUid 优先于匿名身份', () => {
    expect(
      getShareChatOutLinkUid({
        customUid: 'custom-uid',
        allowAnonymous: true,
        localUId: anonymousUId
      })
    ).toBe('custom-uid');
  });

  it('全部为空时返回空字符串', () => {
    expect(getShareChatOutLinkUid({})).toBe('');
  });
});
