import React, { useCallback, useState } from 'react';
import { Box, Checkbox, Divider, Flex } from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { filterSensitiveNodesData } from '@/web/core/workflow/utils';
import { useCopyData } from '@fastgpt/web/hooks/useCopyData';
import MyPopover from '@fastgpt/web/components/common/MyPopover';
import { fileDownload } from '@/web/common/file/utils';
import type { AppChatConfigType } from '@fastgpt/global/core/app/type';
import type { AppFormEditFormType } from '@fastgpt/global/core/app/formEdit/type';
import MyBox from '@fastgpt/web/components/common/MyBox';
import { filterSensitiveFormData } from '@/web/core/app/utils';
import { type RequireOnlyOne } from '@fastgpt/global/common/type/utils';
import { type StoreNodeItemType } from '@fastgpt/global/core/workflow/type/node';
import { type StoreEdgeItemType } from '@fastgpt/global/core/workflow/type/edge';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';

type ExportConfigPopoverProps = {
  appName: string;
  appIntro?: string;
  chatConfig?: AppChatConfigType;
  filterSensitiveInfo?: boolean;
  onFilterSensitiveInfoChange?: (value: boolean) => void;
} & RequireOnlyOne<{
  getWorkflowData: () =>
    | {
        nodes: StoreNodeItemType[];
        edges: StoreEdgeItemType[];
      }
    | undefined;
  appForm: AppFormEditFormType;
}>;

const ExportConfigPopover = ({
  appForm,
  getWorkflowData,
  chatConfig,
  appName,
  appIntro,
  filterSensitiveInfo: filterSensitiveInfoProp,
  onFilterSensitiveInfoChange
}: ExportConfigPopoverProps) => {
  const { t } = useTranslation();
  const { copyData } = useCopyData();

  const [localFilterSensitiveInfo, setLocalFilterSensitiveInfo] = useState<boolean>(true);
  const filterSensitiveInfo = filterSensitiveInfoProp ?? localFilterSensitiveInfo;

  const setFilterSensitiveInfo = useCallback(
    (value: boolean) => {
      onFilterSensitiveInfoChange?.(value);

      if (filterSensitiveInfoProp === undefined) {
        setLocalFilterSensitiveInfo(value);
      }
    },
    [filterSensitiveInfoProp, onFilterSensitiveInfoChange]
  );

  const onExportWorkflow = useCallback(
    async (mode: 'copy' | 'json') => {
      let config = '';

      if (appForm) {
        config = JSON.stringify(
          {
            ...(filterSensitiveInfo ? filterSensitiveFormData(appForm) : appForm),
            name: appName,
            intro: appIntro
          },
          null,
          2
        );
      } else if (getWorkflowData) {
        const workflowData = getWorkflowData();
        if (!workflowData) return;
        config = JSON.stringify(
          {
            name: appName,
            intro: appIntro,
            nodes: filterSensitiveInfo
              ? filterSensitiveNodesData(workflowData.nodes)
              : workflowData.nodes,
            edges: workflowData.edges,
            chatConfig
          },
          null,
          2
        );
      }

      if (!config) {
        return;
      }

      if (mode === 'copy') {
        copyData(
          config,
          filterSensitiveInfo
            ? t('app:export_filtered_sensitive_config_successful')
            : t('app:export_config_successful')
        );
      } else if (mode === 'json') {
        fileDownload({
          text: config,
          type: 'application/json;charset=utf-8',
          filename: `${appName}.json`
        });
      }
    },
    [appForm, appName, appIntro, chatConfig, copyData, getWorkflowData, t, filterSensitiveInfo]
  );

  return (
    <MyPopover
      placement={'right-start'}
      offset={[0, 20]}
      hasArrow
      trigger={'hover'}
      w={'8.8rem'}
      Trigger={
        <MyBox
          display={'flex'}
          cursor={'pointer'}
          onClick={(e) => e.stopPropagation()}
          data-testid="app-detail-export-config-popover-box-1"
        >
          <MyIcon
            name={'export'}
            w={'16px'}
            mr={2}
            data-testid="app-detail-export-config-popover-icon-1"
          />
          <Box fontSize={'sm'} data-testid="app-detail-export-config-popover-box-1-1">
            {t('app:export_configs')}
          </Box>
        </MyBox>
      }
    >
      {({ onClose }) => (
        <Box
          p={1}
          onClick={(e) => e.stopPropagation()}
          data-testid="app-detail-export-config-popover-box-2"
        >
          <Flex
            py={'0.38rem'}
            px={1}
            color={'myGray.600'}
            _hover={{
              bg: 'myGray.05',
              color: 'primary.600',
              cursor: 'pointer'
            }}
            borderRadius={'xs'}
            onClick={() => onExportWorkflow('copy')}
            data-testid="app-detail-export-config-popover-flex-1"
          >
            <MyIcon
              name={'copy'}
              w={'1rem'}
              mr={2}
              data-testid="app-detail-export-config-popover-icon-2"
            />
            <Box fontSize={'mini'} data-testid="app-detail-export-config-popover-box-3">
              {t('common:copy_to_clipboard')}
            </Box>
          </Flex>
          <Flex
            py={'0.38rem'}
            px={1}
            color={'myGray.600'}
            _hover={{
              bg: 'myGray.05',
              color: 'primary.600',
              cursor: 'pointer'
            }}
            borderRadius={'xs'}
            onClick={() => onExportWorkflow('json')}
            data-testid="app-detail-export-config-popover-flex-2"
          >
            <MyIcon
              name={'configmap'}
              w={'1rem'}
              mr={2}
              data-testid="app-detail-export-config-popover-icon-3"
            />
            <Box fontSize={'mini'} data-testid="app-detail-export-config-popover-box-4">
              {t('common:export_to_json')}
            </Box>
          </Flex>

          <Divider data-testid="app-detail-export-config-popover-divider-1" />

          <Flex
            py={'0.38rem'}
            px={1}
            alignItems={'center'}
            color={'myGray.600'}
            _hover={{
              bg: 'myGray.05',
              color: 'primary.600',
              cursor: 'pointer'
            }}
            borderRadius={'xs'}
            onClick={() => setFilterSensitiveInfo(!filterSensitiveInfo)}
            data-testid="app-detail-export-config-popover-flex-3"
          >
            <Checkbox
              flex={1}
              size="sm"
              colorScheme="primary"
              isChecked={filterSensitiveInfo}
              pointerEvents={'none'}
              data-testid="app-detail-export-config-popover-checkbox-el-1"
            >
              <Box fontSize={'mini'} data-testid="app-detail-export-config-popover-box-5">
                {t('common:filter_sensitive_info')}
              </Box>
            </Checkbox>
            <Box
              display={'flex'}
              alignItems={'center'}
              ml={1}
              flexShrink={0}
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              data-testid="app-detail-export-config-popover-box-6"
            >
              <QuestionTip
                color={'inherit'}
                maxW={'320px'}
                label={t('common:filter_sensitive_info_tip')}
                data-testid="app-detail-export-config-popover-question-tip-1"
              />
            </Box>
          </Flex>
        </Box>
      )}
    </MyPopover>
  );
};

export default React.memo(ExportConfigPopover);
