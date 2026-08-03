import { Box, Button, Flex, HStack, useDisclosure } from '@chakra-ui/react';
import MyPopover from '@fastgpt/web/components/common/MyPopover';
import React, { useState } from 'react';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useTranslation } from 'next-i18next';
import MyBox from '@fastgpt/web/components/common/MyBox';
import { useToast } from '@fastgpt/web/hooks/useToast';
import SaveAndPublishModal from '../../WorkflowComponents/Flow/components/SaveAndPublish';
import { useMemoEnhance } from '@fastgpt/web/hooks/useMemoEnhance';

const SaveButton = ({
  colorSchema,
  isLoading,
  onClickSave,
  checkData
}: {
  colorSchema: 'primary' | 'black';
  isLoading: boolean;
  onClickSave: (options: { isPublish?: boolean; versionName?: string }) => Promise<void>;
  checkData?: () => boolean | undefined;
}) => {
  const { t } = useTranslation();
  const [isSave, setIsSave] = useState(false);
  const { toast } = useToast({
    containerStyle: {
      mt: '60px',
      fontSize: 'sm'
    }
  });

  const {
    isOpen: isSaveAndPublishModalOpen,
    onOpen: onSaveAndPublishModalOpen,
    onClose: onSaveAndPublishModalClose
  } = useDisclosure();

  const { bg, color } = useMemoEnhance(() => {
    if (colorSchema === 'primary') {
      return {
        bg: undefined,
        color: 'primary.600'
      };
    }

    return {
      bg: 'black',
      color: 'myGray.900'
    };
  }, [colorSchema]);

  return (
    <Box
      flexShrink={0}
      sx={{
        section: {
          width: 'auto'
        }
      }}
      data-testid="app-detail-workflow-components-save-button-box-1"
    >
      <MyPopover
        placement={'bottom-end'}
        hasArrow={false}
        offset={[2, 4]}
        w={'124px'}
        onOpenFunc={() => setIsSave(true)}
        onCloseFunc={() => setIsSave(false)}
        trigger={'hover'}
        Trigger={
          <Button
            w={'95px'}
            h={'34px'}
            bg={bg}
            color={'white'}
            data-testid="app-detail-workflow-components-save-button-button-el-1"
          >
            <Flex gap={2} data-testid="app-detail-workflow-components-save-button-flex-1">
              <Box data-testid="app-detail-workflow-components-save-button-box-2">
                {t('common:Save')}
              </Box>
              <MyIcon
                name={isSave ? 'core/chat/chevronUp' : 'core/chat/chevronDown'}
                w={['14px', '16px']}
                data-testid="app-detail-workflow-components-save-button-icon-1"
              />
            </Flex>
          </Button>
        }
      >
        {({ onClose }) => (
          <Box p={1.5} data-testid="app-detail-workflow-components-save-button-box-3">
            <MyBox
              display={'flex'}
              alignItems={'center'}
              gap={2}
              p={1.5}
              rounded={'4px'}
              _hover={{ color, bg: 'rgba(17, 24, 36, 0.05)' }}
              cursor={'pointer'}
              isLoading={isLoading}
              onClick={async () => {
                await onClickSave({});
                toast({
                  status: 'success',
                  title: t('app:saved_success'),
                  position: 'top-right',
                  isClosable: true
                });
                onClose();
                setIsSave(false);
              }}
              data-testid="app-detail-workflow-components-save-button-box-1-1"
            >
              <MyIcon
                name={'core/workflow/upload'}
                w={'1rem'}
                data-testid="app-detail-workflow-components-save-button-icon-2"
              />
              <Box fontSize={'sm'} data-testid="app-detail-workflow-components-save-button-box-4">
                {t('common:core.workflow.Save to cloud')}
              </Box>
            </MyBox>
            <HStack
              p={1.5}
              rounded={'4px'}
              _hover={{ color, bg: 'rgba(17, 24, 36, 0.05)' }}
              cursor={'pointer'}
              onClick={() => {
                const canOpen = !checkData || checkData();
                if (canOpen) {
                  onSaveAndPublishModalOpen();
                }
                onClose();
                setIsSave(false);
              }}
              data-testid="app-detail-workflow-components-save-button-hstack-1"
            >
              <MyIcon
                name={'core/workflow/publish'}
                w={'1rem'}
                data-testid="app-detail-workflow-components-save-button-icon-3"
              />
              <Box fontSize={'sm'} data-testid="app-detail-workflow-components-save-button-box-5">
                {t('common:core.workflow.Save and publish')}
              </Box>
            </HStack>
          </Box>
        )}
      </MyPopover>
      {isSaveAndPublishModalOpen && (
        <SaveAndPublishModal
          isLoading={isLoading}
          onClose={onSaveAndPublishModalClose}
          onClickSave={onClickSave}
          data-testid="app-detail-workflow-components-save-button-saveandpublishmod"
        />
      )}
    </Box>
  );
};

export default React.memo(SaveButton);
