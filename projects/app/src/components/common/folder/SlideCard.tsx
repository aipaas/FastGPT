import { Box, Button, Flex, HStack } from '@chakra-ui/react';
import React from 'react';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { FolderIcon } from '@fastgpt/global/common/file/image/constants';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import MyDivider from '@fastgpt/web/components/common/MyDivider';
import { useTranslation } from 'next-i18next';
import CollaboratorContextProvider, {
  type MemberManagerInputPropsType
} from '../../support/permission/MemberManager/context';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import ResumeInherit from '@/components/support/permission/ResumeInheritText';
import PopoverConfirm from '@fastgpt/web/components/common/MyPopover/PopoverConfirm';

const FolderSlideCard = ({
  refreshDeps,
  name,
  intro,
  onEdit,
  onMove,
  deleteTip,
  onDelete,

  managePer,
  isInheritPermission,
  resumeInheritPermission,
  hasParent,
  refetchResource
}: {
  refreshDeps?: any[];
  name: string;
  intro?: string;
  onEdit: () => void;
  onMove: () => void;
  deleteTip: string;
  onDelete: () => void;

  managePer: MemberManagerInputPropsType;

  isInheritPermission?: boolean;
  resumeInheritPermission?: () => Promise<void>;
  hasParent?: boolean;
  refetchResource?: () => Promise<any>;
}) => {
  const { t } = useTranslation();
  const { feConfigs } = useSystemStore();

  return (
    <Box w={'13rem'} data-testid="common-folder-slide-card-box-1">
      <Box data-testid="common-folder-slide-card-box-2">
        <HStack data-testid="common-folder-slide-card-hstack-1">
          <MyIcon name={FolderIcon} w={'1.5rem'} data-testid="common-folder-slide-card-icon-1" />
          <Box
            color={'myGray.900'}
            overflow={'hidden'}
            textOverflow={'ellipsis'}
            whiteSpace={'nowrap'}
            data-testid="common-folder-slide-card-box-3"
          >
            {name}
          </Box>
          <MyIcon
            name={'edit'}
            _hover={{ color: 'primary.600' }}
            w={'0.875rem'}
            cursor={'pointer'}
            onClick={onEdit}
            data-testid="common-folder-slide-card-icon-2"
          />
        </HStack>
        <Box
          mt={3}
          fontSize={'sm'}
          color={'myGray.500'}
          cursor={'pointer'}
          onClick={onEdit}
          data-testid="common-folder-slide-card-box-4"
        >
          {intro || t('common:not_yet_introduced')}
        </Box>
      </Box>

      {managePer.permission.hasManagePer && (
        <>
          <MyDivider my={6} data-testid="common-folder-slide-card-divider-1" />

          <Box data-testid="common-folder-slide-card-box-5">
            <FormLabel data-testid="common-folder-slide-card-form-label-1">
              {t('common:Operation')}
            </FormLabel>

            <Button
              variant={'transparentBase'}
              pl={1}
              leftIcon={
                <MyIcon
                  name={'common/file/move'}
                  w={'1rem'}
                  data-testid="common-folder-slide-card-icon-3"
                />
              }
              transform={'none !important'}
              w={'100%'}
              justifyContent={'flex-start'}
              size={'sm'}
              fontSize={'mini'}
              mt={4}
              onClick={onMove}
              data-testid="common-folder-slide-card-move-btn"
            >
              {t('common:Move')}
            </Button>
            {managePer.permission.isOwner && (
              <PopoverConfirm
                Trigger={
                  <Button
                    variant={'transparentDanger'}
                    pl={1}
                    leftIcon={
                      <MyIcon
                        name={'delete'}
                        w={'1rem'}
                        data-testid="common-folder-slide-card-icon-4"
                      />
                    }
                    transform={'none !important'}
                    w={'100%'}
                    justifyContent={'flex-start'}
                    size={'sm'}
                    fontSize={'mini'}
                    mt={3}
                  >
                    {t('common:delete_folder')}
                  </Button>
                }
                type="delete"
                content={deleteTip}
                onConfirm={onDelete}
              />
            )}
          </Box>
        </>
      )}

      {feConfigs?.isPlus && (
        <>
          <MyDivider my={6} data-testid="common-folder-slide-card-divider-2" />

          <Box data-testid="common-folder-slide-card-box-6">
            {!isInheritPermission && (
              <Box mt={2} data-testid="common-folder-slide-card-box-7">
                <ResumeInherit
                  onResume={() => resumeInheritPermission?.().then(refetchResource)}
                  data-testid="common-folder-slide-card-resumeinherit-el-1"
                />
              </Box>
            )}
            <Box mt={6} data-testid="common-folder-slide-card-box-8">
              <CollaboratorContextProvider
                {...managePer}
                refreshDeps={refreshDeps}
                refetchResource={refetchResource}
                isInheritPermission={isInheritPermission}
                hasParent={hasParent}
                data-testid="common-folder-slide-card-collaboratorcontextprovider-col-1"
              >
                {({ MemberListCard, onOpenManageModal }) => {
                  return (
                    <>
                      <Flex
                        alignItems="center"
                        justifyContent="space-between"
                        data-testid="common-folder-slide-card-flex-1"
                      >
                        <Box
                          fontSize={'sm'}
                          color={'myGray.500'}
                          data-testid="common-folder-slide-card-box-9"
                        >
                          {t('common:permission.Collaborator')}
                        </Box>
                        {managePer.permission.hasManagePer && (
                          <MyTooltip
                            label={t('common:permission.Manage')}
                            data-testid="common-folder-slide-card-tooltip-1"
                          >
                            <MyIcon
                              w="1rem"
                              name="common/settingLight"
                              cursor={'pointer'}
                              _hover={{ color: 'primary.600' }}
                              onClick={onOpenManageModal}
                              data-testid="common-folder-slide-card-commonsetting-light-icon"
                            />
                          </MyTooltip>
                        )}
                      </Flex>
                      <MemberListCard
                        mt={2}
                        tagStyle={{
                          type: 'fill',
                          colorSchema: 'white'
                        }}
                        data-testid="common-folder-slide-card-memberlistcard-list-1"
                      />
                    </>
                  );
                }}
              </CollaboratorContextProvider>
            </Box>
          </Box>
        </>
      )}
    </Box>
  );
};

export default FolderSlideCard;
