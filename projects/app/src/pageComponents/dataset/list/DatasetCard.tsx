import React, { useMemo, useState } from 'react';
import { Box, Flex, HStack } from '@chakra-ui/react';
import { DatasetTypeEnum, DatasetTypeMap } from '@fastgpt/global/core/dataset/constants';
import MyMenu from '@fastgpt/web/components/common/MyMenu';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useRouter } from 'next/router';
import PermissionIconText from '@/components/support/permission/IconText';
import Avatar from '@fastgpt/web/components/common/Avatar';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import { useContextSelector } from 'use-context-selector';
import { DatasetsContext } from '../../../pages/dataset/list/context';
import MyBox from '@fastgpt/web/components/common/MyBox';
import { useTranslation } from 'next-i18next';
import { useSystem } from '@fastgpt/web/hooks/useSystem';
import SideTag from './SideTag';
import { getModelProvider } from '@fastgpt/global/core/ai/provider';
import UserBox from '@fastgpt/web/components/common/UserBox';
import { isDatabaseDataset } from '@/pageComponents/dataset/utils/index';
import { type DatasetListItemType } from '@fastgpt/global/core/dataset/type';

type OpenConfirmFn = (
  onConfirm: () => void,
  onCancel?: () => void,
  content?: string | React.ReactNode
) => () => void;

export type DatasetCardProps = {
  dataset: DatasetListItemType & { label?: string; icon?: string };
  parentDataset: DatasetListItemType | undefined;
  getBoxProps: (params: { dataId: string; isFolder: boolean }) => Record<string, any>;
  setEditPerDatasetId: (id: string) => void;
  openConfirm: OpenConfirmFn;
  onClickDeleteDataset: (id: string) => void;
  exportDataset: (dataset: any) => void;
};

const DatasetCard = React.memo(function DatasetCard({
  dataset,
  parentDataset,
  getBoxProps,
  setEditPerDatasetId,
  openConfirm,
  onClickDeleteDataset,
  exportDataset
}: DatasetCardProps) {
  const { t } = useTranslation();
  const router = useRouter();
  const { isPc } = useSystem();
  const { setMoveDatasetId, setEditedDataset, setSearchKey } = useContextSelector(
    DatasetsContext,
    (v) => v
  );

  const [isHovered, setIsHovered] = useState(false);

  const vectorModelAvatar = getModelProvider(dataset.vectorModel?.provider)?.avatar;

  const hasMenuPer =
    dataset.type === DatasetTypeEnum.folder
      ? dataset.permission.hasManagePer
      : dataset.permission.hasWritePer;

  const menuList = useMemo(
    () => [
      {
        children: [
          {
            icon: 'edit',
            label: t('common:dataset.Edit Info'),
            onClick: () =>
              setEditedDataset({
                id: dataset._id,
                name: dataset.name,
                intro: dataset.intro,
                avatar: dataset.avatar
              })
          },
          ...((parentDataset ? parentDataset : dataset)?.permission.hasManagePer
            ? [
                {
                  icon: 'common/file/move',
                  label: t('common:Move'),
                  onClick: () => {
                    setMoveDatasetId(dataset._id);
                  }
                }
              ]
            : []),
          ...(dataset.permission.hasManagePer
            ? [
                {
                  icon: 'key',
                  label: t('common:permission.Permission'),
                  onClick: () => setEditPerDatasetId(dataset._id)
                }
              ]
            : [])
        ]
      },
      ...(dataset.type !== DatasetTypeEnum.folder && !isDatabaseDataset(dataset.type)
        ? [
            {
              children: [
                {
                  icon: 'export',
                  label: t('common:Export'),
                  onClick: () => {
                    exportDataset(dataset);
                  }
                }
              ]
            }
          ]
        : []),
      ...(dataset.permission.hasManagePer
        ? [
            {
              children: [
                {
                  icon: 'delete',
                  label: t('common:Delete'),
                  type: 'danger' as 'danger',
                  onClick: () => onClickDeleteDataset(dataset._id)
                }
              ]
            }
          ]
        : [])
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dataset, parentDataset, t]
  );

  return (
    <MyTooltip
      label={
        <Flex flexDirection={'column'} alignItems={'center'}>
          <Box fontSize={'xs'} color={'myGray.500'}>
            {dataset.type === DatasetTypeEnum.folder
              ? t('common:open_folder')
              : t('common:folder.open_dataset')}
          </Box>
        </Flex>
      }
    >
      <MyBox
        display={'flex'}
        flexDirection={'column'}
        lineHeight={1.5}
        h="100%"
        pt={5}
        pb={3}
        px={5}
        cursor={'pointer'}
        borderWidth={1.5}
        border={'base'}
        boxShadow={'2'}
        bg={'white'}
        borderRadius={'lg'}
        position={'relative'}
        minH={'150px'}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        {...getBoxProps({
          dataId: dataset._id,
          isFolder: dataset.type === DatasetTypeEnum.folder
        })}
        _hover={{
          borderColor: 'primary.300',
          boxShadow: '1.5',
          '& .delete': {
            display: 'block'
          },
          '& .more': {
            display: 'flex'
          },
          '& .time': {
            display: ['flex', 'none']
          }
        }}
        onClick={() => {
          if (dataset.type === DatasetTypeEnum.folder) {
            setSearchKey('');
            router.push({
              pathname: '/dataset/list',
              query: {
                parentId: dataset._id
              }
            });
          } else {
            router.push({
              pathname: '/dataset/detail',
              query: {
                datasetId: dataset._id
              }
            });
          }
        }}
      >
        <Flex w="100%">
          <Avatar src={dataset.avatar} borderRadius={6} w={'28px'} flexShrink={0} />
          <Box width="0" flex="1" className="textEllipsis" color={'myGray.900'} ml={2}>
            {dataset.name}
          </Box>

          {dataset.type !== DatasetTypeEnum.folder && (
            <Box flexShrink={0} mr={-5}>
              <SideTag
                type={dataset.type}
                py={0.5}
                px={2}
                borderLeftRadius={'sm'}
                borderRightRadius={0}
              />
            </Box>
          )}
        </Flex>

        <Box
          flex={'1 0 72px'}
          py={3}
          textAlign={'justify'}
          wordBreak={'break-all'}
          fontSize={'xs'}
          color={'myGray.500'}
        >
          <Box className={'textEllipsis3'} whiteSpace={'pre-wrap'}>
            {dataset.intro ||
              (dataset.type === DatasetTypeEnum.folder
                ? t('common:core.dataset.Folder placeholder')
                : t('common:core.dataset.Intro Placeholder'))}
          </Box>
        </Box>

        <Flex
          h={'24px'}
          alignItems={'center'}
          justifyContent={'space-between'}
          fontSize={'sm'}
          fontWeight={500}
          color={'myGray.500'}
        >
          <HStack spacing={3.5}>
            <UserBox
              sourceMember={dataset.sourceMember}
              fontSize="xs"
              avatarSize="1rem"
              spacing={0.5}
            />
            <PermissionIconText
              flexShrink={0}
              private={dataset.private}
              iconColor="myGray.400"
              color={'myGray.500'}
            />
          </HStack>

          <HStack>
            {isPc &&
              dataset.type !== DatasetTypeEnum.folder &&
              dataset.type !== DatasetTypeEnum.structureDocument && (
                <HStack spacing={1} className="time">
                  <Avatar src={vectorModelAvatar} w={'0.85rem'} />
                  <Box color={'myGray.500'} fontSize={'mini'}>
                    {dataset.vectorModel?.name}
                  </Box>
                </HStack>
              )}
            {/* 鼠标移入后才挂载 MyMenu，移动端始终挂载（无 hover 事件） */}
            {hasMenuPer && (isHovered || !isPc) && (
              <Box
                className="more"
                display={['', 'none']}
                borderRadius={'md'}
                _hover={{
                  '& .icon': {
                    bg: 'myGray.100'
                  }
                }}
                onClick={(e) => {
                  e.stopPropagation();
                }}
              >
                <MyMenu
                  Button={
                    <Box w={'22px'} h={'22px'}>
                      <MyIcon
                        className="icon"
                        name={'more'}
                        h={'16px'}
                        w={'16px'}
                        px={1}
                        py={1}
                        borderRadius={'md'}
                        cursor={'pointer'}
                      />
                    </Box>
                  }
                  menuList={menuList}
                />
              </Box>
            )}
          </HStack>
        </Flex>
      </MyBox>
    </MyTooltip>
  );
});

export default DatasetCard;
