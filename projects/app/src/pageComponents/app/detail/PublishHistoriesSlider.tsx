import React, { useState } from 'react';
import {
  getAppVersionDetail,
  getAppVersionList,
  updateAppVersion
} from '@/web/core/app/api/version';
import { useScrollPagination } from '@fastgpt/web/hooks/useScrollPagination';
import CustomRightDrawer from '@fastgpt/web/components/common/MyDrawer/CustomRightDrawer';
import { useSafeTranslation } from '@fastgpt/web/hooks/useSafeTranslation';
import { Box, type BoxProps, Button, Flex, Input } from '@chakra-ui/react';
import { useContextSelector } from 'use-context-selector';
import { AppContext } from './context';
import LightRowTabs from '@fastgpt/web/components/common/Tabs/LightRowTabs';
import type { WorkflowSnapshotsType } from './WorkflowComponents/context/workflowSnapshotContext';
import { formatTime2YMDHMS } from '@fastgpt/global/common/string/time';
import Avatar from '@fastgpt/web/components/common/Avatar';
import Tag from '@fastgpt/web/components/common/Tag';
import MyIcon from '@fastgpt/web/components/common/Icon';
import MyPopover from '@fastgpt/web/components/common/MyPopover';
import MyBox from '@fastgpt/web/components/common/MyBox';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { useToast } from '@fastgpt/web/hooks/useToast';
import type {
  AppVersionSchemaType,
  VersionListItemType
} from '@fastgpt/global/core/app/version/type';
import type { SimpleAppSnapshotType } from './Edit/FormComponent/useSnapshots';

const PublishHistoriesSlider = <T extends SimpleAppSnapshotType | WorkflowSnapshotsType>({
  onClose,
  past,
  onSwitchTmpVersion,
  onSwitchCloudVersion,
  positionStyles
}: {
  onClose: () => void;
  past: T[];
  onSwitchTmpVersion: (params: T, customTitle: string) => void;
  onSwitchCloudVersion: (appVersion: AppVersionSchemaType) => void;
  positionStyles?: BoxProps;
}) => {
  const { t } = useSafeTranslation();
  const [currentTab, setCurrentTab] = useState<'myEdit' | 'teamCloud'>('myEdit');

  return (
    <>
      <CustomRightDrawer
        onClose={() => onClose()}
        title={
          (
            <>
              <LightRowTabs
                list={[
                  { label: t('workflow:workflow.My edit'), value: 'myEdit' },
                  { label: t('workflow:workflow.Team cloud'), value: 'teamCloud' }
                ]}
                value={currentTab}
                onChange={setCurrentTab}
                inlineStyles={{ px: 0.5, pb: 2 }}
                gap={5}
                py={0}
                fontSize={'sm'}
                data-testid="app-detail-publish-histories-slider-light-row-tabs-1"
              />
            </>
          ) as any
        }
        maxW={'340px'}
        px={0}
        showMask={false}
        overflow={'unset'}
        {...positionStyles}
      >
        {currentTab === 'myEdit' ? (
          <MyEdit
            past={past}
            onSwitchTmpVersion={onSwitchTmpVersion}
            data-testid="app-detail-publish-histories-slider-myedit-el-1"
          />
        ) : (
          <TeamCloud
            onSwitchCloudVersion={onSwitchCloudVersion}
            data-testid="app-detail-publish-histories-slider-teamcloud-el-1"
          />
        )}
      </CustomRightDrawer>
    </>
  );
};

export default PublishHistoriesSlider;

const MyEdit = <T extends SimpleAppSnapshotType | WorkflowSnapshotsType>({
  past,
  onSwitchTmpVersion
}: {
  past: T[];
  onSwitchTmpVersion: (params: T, customTitle: string) => void;
}) => {
  const { t } = useSafeTranslation();
  const { toast } = useToast();

  return (
    <Flex
      px={5}
      flex={'1 0 0'}
      flexDirection={'column'}
      data-testid="app-detail-publish-histories-slider-flex-1"
    >
      {past.length > 0 && (
        <Box py={2} px={3} data-testid="app-detail-publish-histories-slider-box-1">
          <Button
            variant={'whiteBase'}
            w={'full'}
            h={'30px'}
            onClick={async () => {
              const initialSnapshot = past[past.length - 1];

              onSwitchTmpVersion(initialSnapshot, t(`app:version_initial_copy`));
              toast({
                title: t('workflow:workflow.Switch_success'),
                status: 'success'
              });
            }}
            data-testid="app-detail-publish-histories-slider-async-btn"
          >
            {t('app:version_back')}
          </Button>
        </Box>
      )}
      <Flex
        flex={'1 0 0'}
        flexDirection={'column'}
        overflow={'auto'}
        data-testid="app-detail-publish-histories-slider-flex-2"
      >
        {past.map((item, index) => {
          return (
            <Flex
              key={index}
              alignItems={'center'}
              py={2}
              px={3}
              borderRadius={'md'}
              cursor={'pointer'}
              fontWeight={500}
              _hover={{
                bg: 'primary.50'
              }}
              onClick={() => {
                onSwitchTmpVersion(item, `${t('app:version_copy')}-${item.title}`);
                toast({
                  title: t('workflow:workflow.Switch_success'),
                  status: 'success'
                });
              }}
              data-testid="app-detail-publish-histories-slider-flex-3"
            >
              <Box
                w={'12px'}
                h={'12px'}
                borderWidth={'2px'}
                borderColor={'primary.600'}
                borderRadius={'50%'}
                position={'relative'}
                {...(index !== past.length - 1 && {
                  _after: {
                    content: '""',
                    height: '26px',
                    width: '2px',
                    bgColor: 'myGray.250',
                    position: 'absolute',
                    top: '10px',
                    left: '3px'
                  }
                })}
                data-testid="app-detail-publish-histories-slider-box-2"
              ></Box>
              <Box
                ml={3}
                flex={'1 0 0'}
                fontSize={'sm'}
                overflow="hidden"
                textOverflow="ellipsis"
                whiteSpace="nowrap"
                color={'myGray.900'}
                data-testid="app-detail-publish-histories-slider-box-3"
              >
                {item.title}
              </Box>
            </Flex>
          );
        })}
        <Box
          py={2}
          textAlign={'center'}
          color={'myGray.600'}
          fontSize={'xs'}
          data-testid="app-detail-publish-histories-slider-box-4"
        >
          {t('common:no_more_data')}
        </Box>
      </Flex>
    </Flex>
  );
};

const TeamCloud = ({
  onSwitchCloudVersion
}: {
  onSwitchCloudVersion: (appVersion: AppVersionSchemaType) => void;
}) => {
  const { t } = useSafeTranslation();
  const { appDetail } = useContextSelector(AppContext, (v) => v);

  const {
    ScrollData,
    data: scrollDataList,
    setData
  } = useScrollPagination(getAppVersionList, {
    pageSize: 30,
    params: {
      appId: appDetail._id
    },
    refreshDeps: [appDetail._id]
  });
  const [editIndex, setEditIndex] = useState<number | undefined>(undefined);
  const [hoveredIndex, setHoveredIndex] = useState<number | undefined>(undefined);

  const { toast } = useToast();

  const { runAsync: onChangeVersion, loading: isLoadingVersion } = useRequest(
    async (versionItem: VersionListItemType) => {
      const versionDetail = await getAppVersionDetail(versionItem._id, versionItem.appId);

      if (!versionDetail) return;

      onSwitchCloudVersion(versionDetail);
      toast({
        title: t('workflow:workflow.Switch_success'),
        status: 'success'
      });
    }
  );

  const { runAsync: onUpdateVersion, loading: isEditing } = useRequest(
    async (item: VersionListItemType, name: string) => {
      await updateAppVersion({
        appId: item.appId,
        versionName: name,
        versionId: item._id
      });
      setData((state) =>
        state.map((version) =>
          version._id === item._id ? { ...version, versionName: name } : version
        )
      );
      setEditIndex(undefined);
    }
  );

  return (
    <ScrollData
      flex={'1 0 0'}
      px={5}
      isLoading={isLoadingVersion}
      data-testid="app-detail-publish-histories-slider-scroll-data-1"
    >
      {scrollDataList.map((item, index) => {
        const firstPublishedIndex = scrollDataList.findIndex((data) => data.isPublish);

        return (
          <Flex
            key={item._id}
            alignItems={'center'}
            py={editIndex !== index ? 2 : 1}
            px={3}
            borderRadius={'md'}
            cursor={'pointer'}
            fontWeight={500}
            onMouseEnter={() => setHoveredIndex(index)}
            onMouseLeave={() => setHoveredIndex(undefined)}
            _hover={{
              bg: 'primary.50'
            }}
            onClick={() => editIndex === undefined && onChangeVersion(item)}
            data-testid="app-detail-publish-histories-slider-flex-4"
          >
            <MyPopover
              trigger="hover"
              placement={'bottom-end'}
              w={'208px'}
              h={'72px'}
              Trigger={
                <Box data-testid="app-detail-publish-histories-slider-box-5">
                  <Avatar
                    src={item.sourceMember.avatar}
                    borderRadius={'50%'}
                    w={'24px'}
                    h={'24px'}
                    data-testid="app-detail-publish-histories-slider-avatar-1"
                  />
                </Box>
              }
            >
              {() => (
                <Flex
                  alignItems={'center'}
                  h={'full'}
                  pl={5}
                  gap={2}
                  data-testid="app-detail-publish-histories-slider-flex-5"
                >
                  <Box data-testid="app-detail-publish-histories-slider-box-6">
                    <Avatar
                      src={item.sourceMember.avatar}
                      borderRadius={'50%'}
                      w={'36px'}
                      h={'36px'}
                      data-testid="app-detail-publish-histories-slider-avatar-2"
                    />
                  </Box>
                  <Box data-testid="app-detail-publish-histories-slider-box-7">
                    <Flex
                      gap={1}
                      fontSize={'sm'}
                      color={'myGray.900'}
                      data-testid="app-detail-publish-histories-slider-flex-6"
                    >
                      <Box data-testid="app-detail-publish-histories-slider-box-8">
                        {item.sourceMember.name}
                      </Box>
                      {item.sourceMember.status === 'leave' && (
                        <Tag color="gray" data-testid="app-detail-publish-histories-slider-tag-1">
                          {t('common:user_leaved')}
                        </Tag>
                      )}
                    </Flex>
                    <Box
                      fontSize={'xs'}
                      mt={2}
                      color={'myGray.500'}
                      data-testid="app-detail-publish-histories-slider-box-9"
                    >
                      {formatTime2YMDHMS(item.time)}
                    </Box>
                  </Box>
                </Flex>
              )}
            </MyPopover>
            {editIndex !== index ? (
              <>
                <Box
                  ml={3}
                  flex={'1 0 0'}
                  fontSize={'sm'}
                  display="flex"
                  alignItems="center"
                  overflow="hidden"
                  textOverflow="ellipsis"
                  whiteSpace="nowrap"
                  data-testid="app-detail-publish-histories-slider-box-10"
                >
                  <Box
                    minWidth={0}
                    overflow="hidden"
                    textOverflow="ellipsis"
                    whiteSpace="nowrap"
                    data-testid="app-detail-publish-histories-slider-box-11"
                  >
                    <Box
                      as={'span'}
                      color={'myGray.900'}
                      data-testid="app-detail-publish-histories-slider-box-12"
                    >
                      {t(item.versionName) || formatTime2YMDHMS(item.time)}
                    </Box>
                  </Box>
                  {item.isPublish && (
                    <Tag
                      ml={3}
                      flexShrink={0}
                      type="borderSolid"
                      colorSchema={index === firstPublishedIndex ? 'green' : 'blue'}
                      data-testid="app-detail-publish-histories-slider-tag-2"
                    >
                      {index === firstPublishedIndex
                        ? t('app:app.version_current')
                        : t('app:app.version_past')}
                    </Tag>
                  )}
                </Box>
                {hoveredIndex === index && (
                  <MyIcon
                    name="edit"
                    w={'18px'}
                    ml={2}
                    _hover={{ color: 'primary.600' }}
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditIndex(index);
                    }}
                    data-testid="app-detail-publish-histories-slider-edit-icon"
                  />
                )}
              </>
            ) : (
              <MyBox
                ml={3}
                isLoading={isEditing}
                size={'md'}
                data-testid="app-detail-publish-histories-slider-box-1-1"
              >
                <Input
                  autoFocus
                  h={8}
                  defaultValue={item.versionName || formatTime2YMDHMS(item.time)}
                  onClick={(e) => e.stopPropagation()}
                  onBlur={(e) => onUpdateVersion(item, e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      // @ts-ignore
                      onUpdateVersion(item, e.target.value);
                    }
                  }}
                  data-testid="app-detail-publish-histories-slider-input-1"
                />
              </MyBox>
            )}
          </Flex>
        );
      })}
    </ScrollData>
  );
};
