import React, { useMemo, useState } from 'react';
import { Box, Grid, IconButton, HStack, type UseToastOptions } from '@chakra-ui/react';
import { useRouter } from 'next/router';
import MyIcon from '@fastgpt/web/components/common/Icon';
import Avatar from '@fastgpt/web/components/common/Avatar';
import PermissionIconText from '@/components/support/permission/IconText';
import { useTranslation } from 'next-i18next';
import MyBox from '@fastgpt/web/components/common/MyBox';
import { useContextSelector } from 'use-context-selector';
import { AppListContext } from './context';
import { AppFolderTypeList, AppTypeEnum } from '@fastgpt/global/core/app/constants';
import type { EditResourceInfoFormType } from '@/components/common/Modal/EditResourceModal';
import MyMenu, { type MenuItemType } from '@fastgpt/web/components/common/MyMenu';
import AppTypeTag from './TypeTag';
import { formatTimeToChatTime } from '@fastgpt/global/common/string/time';
import { useSystem } from '@fastgpt/web/hooks/useSystem';
import UserBox from '@fastgpt/web/components/common/UserBox';
import { ChatSidebarPaneEnum } from '@/pageComponents/chat/constants';
import { type AppListItemType, type AppDetailType } from '@fastgpt/global/core/app/type';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import { getAppDetailById } from '@/web/core/app/api';
import { filterSensitiveNodesData } from '@/web/core/workflow/utils';
import { fileDownload } from '@/web/common/file/utils';
import type { EditHttpPluginProps } from './HttpPluginEditModal';

type OpenConfirmFn = (
  onConfirm: () => void,
  onCancel?: () => void,
  content?: string | React.ReactNode
) => () => void;

export type AppCardProps = {
  app: AppListItemType;
  parentApp: AppListItemType | undefined;
  folderDetail: AppDetailType | undefined | null;
  getBoxProps: (params: { dataId: string; isFolder: boolean }) => Record<string, any>;
  setEditedApp: (app: EditResourceInfoFormType) => void;
  setEditHttpPlugin: (props: EditHttpPluginProps) => void;
  setEditPerAppId: (id: string) => void;
  setExportSkillAppId: (id: string) => void;
  openConfirmDel: OpenConfirmFn;
  openConfirmCopy: OpenConfirmFn;
  onclickDelApp: (id: string) => Promise<any>;
  onclickCopy: (params: { appId: string }) => Promise<any>;
  toast: (params: UseToastOptions) => void;
};

const AppCard = React.memo(function AppCard({
  app,
  parentApp,
  folderDetail,
  getBoxProps,
  setEditedApp,
  setEditHttpPlugin,
  setEditPerAppId,
  setExportSkillAppId,
  openConfirmDel,
  openConfirmCopy,
  onclickDelApp,
  onclickCopy,
  toast
}: AppCardProps) {
  const { t } = useTranslation();
  const router = useRouter();
  const { isPc } = useSystem();
  const { setMoveAppId } = useContextSelector(AppListContext, (v) => v);

  const [isHovered, setIsHovered] = useState(false);

  const hasBtnPer = AppFolderTypeList.includes(app.type)
    ? app.permission.hasManagePer
    : app.permission.hasWritePer || app.permission.hasReadChatLogPer;

  const menuList = useMemo(
    () => [
      ...([AppTypeEnum.simple, AppTypeEnum.workflow].includes(app.type)
        ? [
            {
              children: [
                {
                  icon: 'core/chat/chatLight',
                  type: 'grayBg' as MenuItemType,
                  label: t('app:go_to_chat'),
                  onClick: () => {
                    window.open(
                      `/chat?appId=${app._id}&pane=${ChatSidebarPaneEnum.RECENTLY_USED_APPS}`,
                      '_blank'
                    );
                  }
                }
              ]
            }
          ]
        : []),
      ...([AppTypeEnum.plugin].includes(app.type)
        ? [
            {
              children: [
                {
                  icon: 'core/chat/chatLight',
                  type: 'grayBg' as MenuItemType,
                  label: t('app:go_to_run'),
                  onClick: () => {
                    window.open(
                      `/chat?appId=${app._id}&pane=${ChatSidebarPaneEnum.RECENTLY_USED_APPS}`,
                      '_blank'
                    );
                  }
                }
              ]
            }
          ]
        : []),
      ...(app.permission.hasManagePer
        ? [
            {
              children: [
                {
                  icon: 'edit',
                  type: 'grayBg' as MenuItemType,
                  label: t('common:dataset.Edit Info'),
                  onClick: () => {
                    if (app.type === AppTypeEnum.httpPlugin) {
                      setEditHttpPlugin({
                        id: app._id,
                        name: app.name,
                        avatar: app.avatar,
                        intro: app.intro,
                        pluginData: app.pluginData
                      });
                    } else {
                      setEditedApp({
                        id: app._id,
                        avatar: app.avatar,
                        name: app.name,
                        intro: app.intro
                      });
                    }
                  }
                },
                ...(folderDetail?.type === AppTypeEnum.httpPlugin &&
                !(parentApp ? parentApp.permission : app.permission).hasManagePer
                  ? []
                  : [
                      {
                        icon: 'common/file/move',
                        type: 'grayBg' as MenuItemType,
                        label: t('common:move_to'),
                        onClick: () => setMoveAppId(app._id)
                      }
                    ]),
                ...(app.permission.hasManagePer
                  ? [
                      {
                        icon: 'key',
                        type: 'grayBg' as MenuItemType,
                        label: t('common:permission.Permission'),
                        onClick: () => setEditPerAppId(app._id)
                      }
                    ]
                  : [])
              ]
            }
          ]
        : []),
      ...([AppTypeEnum.workflow, AppTypeEnum.assistant].includes(app.type) &&
      app.permission.hasManagePer
        ? [
            {
              children: [
                {
                  icon: 'core/skill/skill',
                  type: 'grayBg' as MenuItemType,
                  label: t('skill:export_as_skill'),
                  onClick: () => setExportSkillAppId(app._id)
                },
                {
                  icon: 'export',
                  type: 'grayBg' as MenuItemType,
                  label: t('app:export_configs'),
                  onClick: async () => {
                    try {
                      const appDetail = await getAppDetailById(app._id);
                      const config = JSON.stringify(
                        {
                          nodes: filterSensitiveNodesData(appDetail.modules),
                          edges: appDetail.edges,
                          chatConfig: appDetail.chatConfig
                        },
                        null,
                        2
                      );
                      fileDownload({
                        text: config,
                        type: 'application/json;charset=utf-8',
                        filename: `${app.name}.json`
                      });
                    } catch (error) {
                      console.error('Export config failed:', error);
                      toast({ title: t('app:export_configs_failed'), status: 'error' });
                    }
                  }
                }
              ]
            }
          ]
        : []),
      ...(!app.permission?.hasManagePer ||
      app.type === AppTypeEnum.folder ||
      app.type === AppTypeEnum.workflow ||
      app.type === AppTypeEnum.assistant
        ? []
        : [
            {
              children: [
                {
                  icon: 'export',
                  type: 'grayBg' as MenuItemType,
                  label: t('app:export_configs'),
                  onClick: async () => {
                    try {
                      const appDetail = await getAppDetailById(app._id);
                      const config = JSON.stringify(
                        {
                          nodes: filterSensitiveNodesData(appDetail.modules),
                          edges: appDetail.edges,
                          chatConfig: appDetail.chatConfig
                        },
                        null,
                        2
                      );
                      fileDownload({
                        text: config,
                        type: 'application/json;charset=utf-8',
                        filename: `${app.name}.json`
                      });
                    } catch (error) {
                      console.error('Export config failed:', error);
                      toast({ title: t('app:export_configs_failed'), status: 'error' });
                    }
                  }
                }
              ]
            }
          ]),
      ...(!app.permission?.hasWritePer ||
      app.type === AppTypeEnum.toolSet ||
      app.type === AppTypeEnum.folder ||
      app.type === AppTypeEnum.httpPlugin
        ? []
        : [
            {
              children: [
                {
                  icon: 'copy',
                  type: 'grayBg' as MenuItemType,
                  label: t('app:copy_one_app'),
                  onClick: () => openConfirmCopy(() => onclickCopy({ appId: app._id }))()
                }
              ]
            }
          ]),
      ...(app.permission.isOwner
        ? [
            {
              children: [
                {
                  type: 'danger' as 'danger',
                  icon: 'delete',
                  label: t('common:Delete'),
                  onClick: () =>
                    openConfirmDel(
                      () => onclickDelApp(app._id),
                      undefined,
                      app.type === AppTypeEnum.folder
                        ? t('app:confirm_delete_folder_tip')
                        : t('app:confirm_del_app_tip', { name: app.name })
                    )()
                }
              ]
            }
          ]
        : [])
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [app, folderDetail, parentApp, t]
  );

  return (
    <MyTooltip
      h="100%"
      label={
        app.type === AppTypeEnum.folder
          ? t('common:open_folder')
          : app.permission.hasWritePer || app.permission.hasReadChatLogPer
            ? t('app:edit_app')
            : t('app:go_to_chat')
      }
    >
      <MyBox
        lineHeight={1.5}
        h="100%"
        pt={5}
        pb={3}
        px={5}
        cursor={'pointer'}
        border={'base'}
        boxShadow={'2'}
        bg={'white'}
        borderRadius={'lg'}
        position={'relative'}
        display={'flex'}
        flexDirection={'column'}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        _hover={{
          borderColor: 'primary.300',
          boxShadow: '1.5',
          '& .more': {
            display: 'flex'
          },
          '& .time': {
            display: ['flex', 'none']
          }
        }}
        onClick={() => {
          if (AppFolderTypeList.includes(app.type)) {
            router.push({
              query: {
                ...router.query,
                parentId: app._id
              }
            });
          } else if (app.permission.hasWritePer || app.permission.hasReadChatLogPer) {
            router.push(`/app/detail?appId=${app._id}`);
          } else {
            window.open(
              `/chat?appId=${app._id}&pane=${ChatSidebarPaneEnum.RECENTLY_USED_APPS}`,
              '_blank'
            );
          }
        }}
        {...getBoxProps({
          dataId: app._id,
          isFolder: app.type === AppTypeEnum.folder
        })}
      >
        <HStack>
          <Avatar src={app.avatar} borderRadius={'sm'} w={'1.5rem'} flexShrink={0} />
          <Box width="0" flex="1" className="textEllipsis" color={'myGray.900'}>
            {app.name}
          </Box>
          <Box mr={'-1.25rem'} flexShrink={0}>
            <AppTypeTag type={app.type} />
          </Box>
        </HStack>
        <Box
          flex={'1 0 72px'}
          py={3}
          textAlign={'justify'}
          wordBreak={'break-all'}
          fontSize={'xs'}
          color={'myGray.500'}
        >
          <Box className={'textEllipsis3'} whiteSpace={'pre-wrap'}>
            {app.intro || t('common:no_intro')}
          </Box>
        </Box>
        <HStack h={'24px'} fontSize={'mini'} color={'myGray.500'} w="full">
          <HStack flex={'1 0 0'}>
            <UserBox
              sourceMember={app.sourceMember}
              fontSize="xs"
              avatarSize="1rem"
              spacing={0.5}
            />
            <PermissionIconText
              private={app.private}
              color={'myGray.500'}
              iconColor={'myGray.400'}
              w={'0.875rem'}
            />
          </HStack>
          <HStack>
            {isPc && (
              <HStack spacing={0.5} className="time">
                <MyIcon name={'history'} w={'0.85rem'} color={'myGray.400'} />
                <Box color={'myGray.500'}>
                  {t(formatTimeToChatTime(app.updateTime) as any).replace('#', ':')}
                </Box>
              </HStack>
            )}
            {/* 鼠标移入后才挂载 MyMenu，移动端始终挂载（无 hover 事件） */}
            {hasBtnPer && (isHovered || !isPc) && (
              <Box className="more" display={['', 'none']}>
                <MyMenu
                  size={'xs'}
                  Button={
                    <IconButton
                      size={'xsSquare'}
                      variant={'transparentBase'}
                      icon={<MyIcon name={'more'} w={'0.875rem'} color={'myGray.500'} />}
                      aria-label={''}
                    />
                  }
                  menuList={menuList}
                />
              </Box>
            )}
          </HStack>
        </HStack>
      </MyBox>
    </MyTooltip>
  );
});

export default AppCard;
