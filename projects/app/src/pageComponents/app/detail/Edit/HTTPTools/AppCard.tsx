import { Box, Button, Flex, HStack, IconButton } from '@chakra-ui/react';
import React, { useState } from 'react';
import { AppContext } from '../../context';
import { useContextSelector } from 'use-context-selector';
import Avatar from '@fastgpt/web/components/common/Avatar';
import { useTranslation } from 'next-i18next';
import MyIcon from '@fastgpt/web/components/common/Icon';
import MyMenu from '@fastgpt/web/components/common/MyMenu';
import { type AppSchemaType } from '@fastgpt/global/core/app/type';
import TagsEditModal from '../../TagsEditModal';

const AppCard = () => {
  const { t } = useTranslation();

  const appDetail = useContextSelector(AppContext, (v) => v.appDetail);
  const onOpenInfoEdit = useContextSelector(AppContext, (v) => v.onOpenInfoEdit);
  const onDelApp = useContextSelector(AppContext, (v) => v.onDelApp);

  const [TeamTagsSet, setTeamTagsSet] = useState<AppSchemaType>();

  return (
    <>
      <Box
        px={[4, 6]}
        py={4}
        position={'relative'}
        data-testid="app-detail-edit-httptools-app-card-box-1"
      >
        <Flex alignItems={'center'} data-testid="app-detail-edit-httptools-app-card-flex-1">
          <Avatar
            src={appDetail.avatar}
            borderRadius={'md'}
            w={'28px'}
            data-testid="app-detail-edit-httptools-app-card-avatar-1"
          />
          <Box
            ml={3}
            fontWeight={'bold'}
            fontSize={'md'}
            flex={'1 0 0'}
            color={'myGray.900'}
            data-testid="app-detail-edit-httptools-app-card-box-2"
          >
            {appDetail.name}
          </Box>
        </Flex>
        <Box
          flex={1}
          mt={3}
          mb={4}
          className={'textEllipsis3'}
          wordBreak={'break-all'}
          color={'myGray.600'}
          fontSize={'xs'}
          minH={'46px'}
          data-testid="app-detail-edit-httptools-app-card-box-3"
        >
          {appDetail.intro || t('common:core.app.tip.Add a intro to app')}
        </Box>
        <HStack alignItems={'center'} data-testid="app-detail-edit-httptools-app-card-hstack-1">
          {appDetail.permission.hasManagePer && (
            <Button
              size={['sm', 'md']}
              variant={'whitePrimary'}
              leftIcon={
                <MyIcon
                  name={'common/settingLight'}
                  w={'16px'}
                  data-testid="app-detail-edit-httptools-app-card-icon-1"
                />
              }
              onClick={onOpenInfoEdit}
              data-testid="app-detail-edit-httptools-app-card-open-info-edit-btn"
            >
              {t('common:Setting')}
            </Button>
          )}
          {appDetail.permission.isOwner && (
            <MyMenu
              size={'xs'}
              Button={
                <IconButton
                  variant={'whitePrimary'}
                  size={['smSquare', 'mdSquare']}
                  icon={
                    <MyIcon
                      name={'more'}
                      w={'1rem'}
                      data-testid="app-detail-edit-httptools-app-card-icon-2"
                    />
                  }
                  aria-label={''}
                />
              }
              menuList={[
                {
                  children: [
                    {
                      icon: 'delete',
                      type: 'danger',
                      label: t('common:Delete'),
                      onClick: onDelApp
                    }
                  ]
                }
              ]}
            />
          )}
          <Box flex={1} data-testid="app-detail-edit-httptools-app-card-box-4" />
        </HStack>
      </Box>
      {TeamTagsSet && (
        <TagsEditModal
          onClose={() => setTeamTagsSet(undefined)}
          data-testid="app-detail-edit-httptools-app-card-tagseditmodal-modal-1"
        />
      )}
    </>
  );
};

export default React.memo(AppCard);
