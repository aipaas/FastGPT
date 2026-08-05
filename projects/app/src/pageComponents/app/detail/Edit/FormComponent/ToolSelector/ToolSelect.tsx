import { Box, Button, Flex, Grid, useDisclosure } from '@chakra-ui/react';
import React, { useState } from 'react';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useTranslation } from 'next-i18next';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import { SmallAddIcon } from '@chakra-ui/icons';
import { type AppFileSelectConfigType } from '@fastgpt/global/core/app/type/config.schema';
import type { AppFormEditFormType } from '@fastgpt/global/core/app/formEdit/type';
import type { SelectedToolItemType } from '@fastgpt/global/core/app/formEdit/type';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import ToolSelectModal from './ToolSelectModal';

import Avatar from '@fastgpt/web/components/common/Avatar';
import ConfigToolModal from '../../component/ConfigToolModal';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import { formatToolError } from '@fastgpt/global/core/app/utils';
import { PluginStatusEnum, PluginStatusMap } from '@fastgpt/global/core/plugin/type';
import MyTag from '@fastgpt/web/components/common/Tag/index';
import MyIconButton from '@fastgpt/web/components/common/Icon/button';
import type { LLMModelItemType } from '@fastgpt/global/core/ai/model.schema';

const ToolSelect = ({
  topAgentSelectedTools,
  selectedModel,
  selectedTools = [],
  fileSelectConfig = {},
  onAddTool,
  onUpdateTool,
  onRemoveTool
}: {
  topAgentSelectedTools?: SelectedToolItemType[];
  selectedModel?: LLMModelItemType;
  selectedTools?: SelectedToolItemType[];
  fileSelectConfig?: AppFileSelectConfigType;
  onAddTool: (tool: SelectedToolItemType) => void;
  onUpdateTool: (tool: SelectedToolItemType) => void;
  onRemoveTool: (id: string) => void;
}) => {
  const { t } = useTranslation();

  const [configTool, setConfigTool] = useState<AppFormEditFormType['selectedTools'][number] | null>(
    null
  );

  const {
    isOpen: isOpenToolsSelect,
    onOpen: onOpenToolsSelect,
    onClose: onCloseToolsSelect
  } = useDisclosure();

  return (
    <>
      <Flex
        h={'32px'}
        alignItems={'center'}
        data-testid="app-detail-edit-form-component-tool-selector-tool-select-fle"
      >
        <Flex
          alignItems={'center'}
          flex={1}
          data-testid="app-detail-edit-form-component-tool-selector-tool-selec-2"
        >
          <FormLabel
            color={'myWhite.1000'}
            fontWeight="600"
            data-testid="app-detail-edit-form-component-tool-selector-tool-select-for"
          >
            {t('app:tools')}
          </FormLabel>
          <QuestionTip
            ml={1}
            label={t('app:tools_tip')}
            data-testid="app-detail-edit-form-component-tool-selector-tool-select-que"
          />
        </Flex>
        <Button
          variant={'transparentBase'}
          leftIcon={
            <MyIcon
              name="core/chat/sendLight"
              w={'14px'}
              transform="rotate(-135deg)"
              data-testid="app-detail-edit-form-component-tool-selector-tool-select-cor"
            />
          }
          mr={'-5px'}
          size={'sm'}
          fontSize={'sm'}
          onClick={onOpenToolsSelect}
          data-testid="app-detail-edit-form-component-tool-selector-tool-select-ope"
        >
          {t('common:Choose')}
        </Button>
      </Flex>
      <Grid
        mt={selectedTools.length > 0 ? 2 : 0}
        gridTemplateColumns={'repeat(2, minmax(0, 1fr))'}
        gridGap={[2, 4]}
        data-testid="app-detail-edit-form-component-tool-selector-tool-select-gri"
      >
        {selectedTools.map((item) => {
          const toolError = formatToolError(item.pluginData?.error);
          // 即将下架/已下架
          const status = item.status || item.pluginData?.status;

          const hasFormInput =
            item.configStatus === 'configured' || item.configStatus === 'waitingForConfig';
          const isUnconfigured = item.configStatus === 'waitingForConfig';

          return (
            <MyTooltip
              key={item.id}
              label={item.intro}
              data-testid="app-detail-edit-form-component-tool-selector-tool-select-too"
            >
              <Flex
                overflow={'hidden'}
                alignItems={'center'}
                p={3}
                bg={'white'}
                h="40px"
                borderRadius={'4px'}
                border={'1px solid #E8EBF0'}
                borderColor={toolError ? 'red.600' : ''}
                userSelect={'none'}
                _hover={{
                  borderColor: toolError ? 'red.600' : 'primary.300',
                  '.delete': {
                    display: 'flex'
                  },
                  '.hoverStyle': {
                    display: 'flex'
                  },
                  '.unHoverStyle': {
                    display: 'none'
                  }
                }}
                data-testid="app-detail-edit-form-component-tool-selector-tool-selec-3"
              >
                <Avatar
                  src={item.avatar}
                  w={'1.5rem'}
                  h={'1.5rem'}
                  borderRadius={'sm'}
                  data-testid="app-detail-edit-form-component-tool-selector-tool-select-ava"
                />
                <Box
                  flex={'1 0 0'}
                  ml={2}
                  gap={2}
                  className={'textEllipsis'}
                  fontSize={'sm'}
                  color={'myGray.900'}
                  data-testid="app-detail-edit-form-component-tool-selector-tool-select-box"
                >
                  {item.name}
                </Box>

                {status !== undefined && status !== PluginStatusEnum.Normal && (
                  <MyTooltip
                    label={t(PluginStatusMap[status].tooltip)}
                    data-testid="app-detail-edit-form-component-tool-selector-tool-selec-45"
                  >
                    <MyTag
                      display={'block'}
                      className="unHoverStyle"
                      mr={2}
                      colorSchema={PluginStatusMap[status].tagColor}
                      type="borderFill"
                      data-testid="app-detail-edit-form-component-tool-selector-tool-select-tag"
                    >
                      {t(PluginStatusMap[status].label)}
                    </MyTag>
                  </MyTooltip>
                )}
                {toolError && (
                  <MyTag
                    colorSchema="red"
                    type="fill"
                    className="unHoverStyle"
                    data-testid="app-detail-edit-form-component-tool-selector-tool-selec-46"
                  >
                    <MyIcon
                      name={'common/error'}
                      w={'14px'}
                      mr={1}
                      data-testid="app-detail-edit-form-component-tool-selector-tool-select-ico"
                    />
                    <Box
                      color={'red.600'}
                      maxW={'150px'}
                      className="textEllipsis"
                      data-testid="app-detail-edit-form-component-tool-selector-tool-selec-4"
                    >
                      {t(toolError as any)}
                    </Box>
                  </MyTag>
                )}
                {isUnconfigured && (
                  <MyTag
                    colorSchema="blue"
                    type="fill"
                    className="unHoverStyle"
                    data-testid="app-detail-edit-form-component-tool-selector-tool-selec-49"
                  >
                    {t('app:wait_for_config')}
                  </MyTag>
                )}
                {/* Edit icon */}
                {hasFormInput && !toolError && (
                  <MyIconButton
                    className="hoverStyle"
                    display={['flex', 'none']}
                    icon="common/setting"
                    onClick={() => setConfigTool(item)}
                    data-testid="app-detail-edit-form-component-tool-selector-tool-select-com"
                  />
                )}
                {/* Delete icon */}
                <Box
                  className="hoverStyle"
                  display={['flex', 'none']}
                  ml={0.5}
                  data-testid="app-detail-edit-form-component-tool-selector-tool-selec-50"
                >
                  <MyIconButton
                    icon="delete"
                    hoverBg="red.50"
                    hoverColor="red.600"
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveTool(item.pluginId!);
                    }}
                    data-testid="app-detail-edit-form-component-tool-selector-tool-select-del"
                  />
                </Box>
              </Flex>
            </MyTooltip>
          );
        })}
      </Grid>

      {isOpenToolsSelect && (
        <ToolSelectModal
          topAgentSelectedTools={topAgentSelectedTools}
          selectedTools={selectedTools}
          fileSelectConfig={fileSelectConfig}
          selectedModel={selectedModel}
          onAddTool={onAddTool}
          onRemoveTool={(e) => {
            onRemoveTool(e.id);
          }}
          onClose={onCloseToolsSelect}
          data-testid="app-detail-edit-form-component-tool-selector-tool-selec-47"
        />
      )}
      {configTool && (
        <ConfigToolModal
          configTool={configTool}
          onCloseConfigTool={() => setConfigTool(null)}
          onAddTool={(e) => {
            onUpdateTool({
              ...e,
              configStatus: 'configured'
            });
          }}
          data-testid="app-detail-edit-form-component-tool-selector-tool-select-con"
        />
      )}
    </>
  );
};

export default React.memo(ToolSelect);
