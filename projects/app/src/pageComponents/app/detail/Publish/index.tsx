import React, { useRef, useState } from 'react';
import { Box, Flex } from '@chakra-ui/react';

import { PublishChannelEnum } from '@fastgpt/global/support/outLink/constant';
import dynamic from 'next/dynamic';

import MyRadio from '@/components/common/MyRadio';
import { useTranslation } from 'next-i18next';

import { useContextSelector } from 'use-context-selector';
import { AppContext } from '../context';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import { useToast } from '@fastgpt/web/hooks/useToast';
import { useUserStore } from '@/web/support/user/useUserStore';
import { UserTagsEnum } from '@fastgpt/global/support/user/type';

const Link = dynamic(() => import('./Link'));
const API = dynamic(() => import('./API'));
const FeiShu = dynamic(() => import('./FeiShu'));
const DingTalk = dynamic(() => import('./DingTalk'));
const Wecom = dynamic(() => import('./Wecom'));
const OffiAccount = dynamic(() => import('./OffiAccount'));
const Wechat = dynamic(() => import('./Wechat'));
const Playground = dynamic(() => import('./Playground'));

const OutLink = () => {
  const { t } = useTranslation();
  const { feConfigs } = useSystemStore();
  const { toast } = useToast();
  const { userInfo } = useUserStore();

  const appId = useContextSelector(AppContext, (v) => v.appId);

  const publishList = useRef([
    {
      icon: '/imgs/modal/shareFill.svg',
      title: t('publish:web_version'),
      desc: t('publish:web_version_desc'),
      value: PublishChannelEnum.share,
      isProFn: false
    },
    {
      icon: 'support/outlink/apikeyFill',
      title: t('common:core.app.Api request'),
      desc: t('common:core.app.Api request desc'),
      value: PublishChannelEnum.apikey,
      isProFn: false
    },
    ...(feConfigs?.show_publish_wechat !== false
      ? [
          {
            icon: 'core/app/publish/wechat',
            title: t('publish:wechat.bot'),
            desc: t('publish:wechat.bot_desc'),
            value: PublishChannelEnum.wechat,
            isProFn: false
          }
        ]
      : []),
    ...(feConfigs?.show_publish_feishu !== false &&
    !userInfo?.tags?.includes(UserTagsEnum.enum.wecom)
      ? [
          {
            icon: 'core/app/publish/lark',
            title: t('publish:feishu_bot'),
            desc: t('publish:feishu_bot_desc'),
            value: PublishChannelEnum.feishu,
            isProFn: true
          }
        ]
      : []),
    ...(feConfigs?.show_publish_dingtalk !== false &&
    !userInfo?.tags?.includes(UserTagsEnum.enum.wecom)
      ? [
          {
            icon: 'common/dingtalkFill',
            title: t('publish:dingtalk.bot'),
            desc: t('publish:dingtalk.bot_desc'),
            value: PublishChannelEnum.dingtalk,
            isProFn: true
          }
        ]
      : []),
    ...(feConfigs?.show_publish_wecom === true
      ? [
          {
            icon: 'core/app/publish/wecom',
            title: t('publish:wecom.bot'),
            desc: t('publish:wecom.bot_desc'),
            value: PublishChannelEnum.wecom,
            isProFn: true
          }
        ]
      : []),
    ...(feConfigs?.show_publish_offiaccount !== false
      ? [
          {
            icon: 'core/app/publish/offiaccount',
            title: t('publish:official_account.wechat'),
            desc: t('publish:official_account.desc'),
            value: PublishChannelEnum.officialAccount,
            isProFn: true
          }
        ]
      : []),

    {
      icon: 'core/chat/sidebar/home',
      title: t('common:navbar.Chat'),
      desc: t('app:publish.chat_desc'),
      value: PublishChannelEnum.playground,
      isProFn: false
    }
  ]);

  const [linkType, setLinkType] = useState<PublishChannelEnum>(PublishChannelEnum.share);

  return (
    <Box
      display={['block', 'flex']}
      overflowY={'auto'}
      overflowX={'hidden'}
      h={'100%'}
      flexDirection={'column'}
      pt={'16px'}
      bg="white"
      borderRadius={'16px'}
      data-testid="app-detail-publish-index-box-1"
    >
      <Box
        mx={'16px'}
        pb="16px"
        borderBottom={'1px solid'}
        borderColor={'myGray.150'}
        data-testid="app-detail-publish-index-box-2"
      >
        <MyRadio
          gridTemplateColumns={[
            'repeat(1,1fr)',
            'repeat(2, 1fr)',
            'repeat(3, 1fr)',
            'repeat(3, 1fr)',
            'repeat(4, 1fr)'
          ]}
          iconSize={'20px'}
          list={publishList.current}
          value={linkType}
          onChange={(e) => {
            const config = publishList.current.find((v) => v.value === e)!;
            if (!feConfigs.isPlus && config.isProFn) {
              toast({
                status: 'warning',
                title: t('common:commercial_function_tip')
              });
            } else {
              setLinkType(e as PublishChannelEnum);
            }
          }}
          data-testid="app-detail-publish-index-myradio-el-1"
        />
      </Box>

      <Flex
        flexDirection={'column'}
        mt={2}
        px={[4, 8]}
        py={[4, 6]}
        flex={1}
        data-testid="app-detail-publish-index-flex-1"
      >
        {linkType === PublishChannelEnum.share && (
          <Link
            appId={appId}
            type={PublishChannelEnum.share}
            data-testid="app-detail-publish-index-link-1"
          />
        )}
        {linkType === PublishChannelEnum.apikey && (
          <API appId={appId} data-testid="app-detail-publish-index-api-el-1" />
        )}
        {linkType === PublishChannelEnum.feishu && (
          <FeiShu appId={appId} data-testid="app-detail-publish-index-feishu-el-1" />
        )}
        {linkType === PublishChannelEnum.dingtalk && (
          <DingTalk appId={appId} data-testid="app-detail-publish-index-dingtalk-el-1" />
        )}
        {linkType === PublishChannelEnum.wecom && (
          <Wecom appId={appId} data-testid="app-detail-publish-index-wecom-el-1" />
        )}
        {linkType === PublishChannelEnum.officialAccount && (
          <OffiAccount appId={appId} data-testid="app-detail-publish-index-offiaccount-el-1" />
        )}
        {linkType === PublishChannelEnum.wechat && (
          <Wechat appId={appId} data-testid="app-detail-publish-index-wechat-el-1" />
        )}
        {linkType === PublishChannelEnum.playground && (
          <Playground appId={appId} data-testid="app-detail-publish-index-playground-el-1" />
        )}
      </Flex>
    </Box>
  );
};

export default OutLink;
