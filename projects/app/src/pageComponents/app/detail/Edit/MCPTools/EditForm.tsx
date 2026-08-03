import { Box, Button, Flex, Input, ModalBody, ModalFooter } from '@chakra-ui/react';
import React, { useState } from 'react';
import MyIcon from '@fastgpt/web/components/common/Icon';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import { useTranslation } from 'next-i18next';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { AppContext } from '../../context';
import { useContextSelector } from 'use-context-selector';
import MyIconButton from '@fastgpt/web/components/common/Icon/button';
import { type McpToolConfigType } from '@fastgpt/global/core/app/tool/mcpTool/type';
import MyModal from '@fastgpt/web/components/common/MyModal';
import Avatar from '@fastgpt/web/components/common/Avatar';
import MyBox from '@fastgpt/web/components/common/MyBox';
import type { GetMcpToolsBodyType } from '@fastgpt/global/openapi/core/app/mcpTools/api';
import { getMCPTools } from '@/web/core/app/api/mcpTools';
import HeaderAuthConfig from '@/components/common/secret/HeaderAuthConfig';
import { type StoreSecretValueType } from '@fastgpt/global/common/secret/type';
import type { JsonSchemaPropertiesItemType } from '@fastgpt/global/core/app/jsonschema';

const EditForm = ({
  url,
  setUrl,
  toolList,
  setToolList,
  currentTool,
  setCurrentTool,
  headerSecret,
  setHeaderSecret
}: {
  url: string;
  setUrl: (url: string) => void;
  toolList: McpToolConfigType[];
  setToolList: (toolList: McpToolConfigType[]) => void;
  currentTool?: McpToolConfigType;
  setCurrentTool: (tool: McpToolConfigType) => void;
  headerSecret: StoreSecretValueType;
  setHeaderSecret: (headerSecret: StoreSecretValueType) => void;
}) => {
  const { t } = useTranslation();

  const [toolDetail, setToolDetail] = useState<McpToolConfigType | null>(null);

  const { runAsync: runGetMCPTools, loading: isGettingTools } = useRequest(
    async (data: GetMcpToolsBodyType) => await getMCPTools(data),
    {
      onSuccess: (res) => {
        setToolList(res);
        setCurrentTool(res[0]);
      },
      errorToast: t('app:MCP_tools_parse_failed')
    }
  );

  return (
    <>
      <Box p={6} data-testid="app-detail-edit-mcptools-edit-form-box-1">
        <Flex alignItems={'center'} data-testid="app-detail-edit-mcptools-edit-form-flex-1">
          <MyIcon
            name={'common/linkBlue'}
            w={'20px'}
            data-testid="app-detail-edit-mcptools-edit-form-icon-1"
          />
          <FormLabel ml={2} flex={1} data-testid="app-detail-edit-mcptools-edit-form-form-label-1">
            {t('app:MCP_tools_url')}
          </FormLabel>
          <HeaderAuthConfig
            storeHeaderSecretConfig={headerSecret}
            onUpdate={setHeaderSecret}
            buttonProps={{
              size: 'sm',
              variant: 'grayGhost'
            }}
            data-testid="app-detail-edit-mcptools-edit-form-headerauthconfig-header-1"
          />
        </Flex>
        <Flex
          alignItems={'center'}
          gap={2}
          mt={3}
          data-testid="app-detail-edit-mcptools-edit-form-flex-2"
        >
          <Input
            h={8}
            placeholder={t('app:MCP_tools_url_placeholder')}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            data-testid="app-detail-edit-mcptools-edit-form-input-1"
          />
          <Button
            size={'sm'}
            variant={'whitePrimary'}
            h={8}
            isLoading={isGettingTools}
            onClick={() => {
              runGetMCPTools({ url, headerSecret });
            }}
            data-testid="app-detail-edit-mcptools-edit-form-btn-1"
          >
            {t('common:Parse')}
          </Button>
        </Flex>

        <Flex alignItems={'center'} mt={6} data-testid="app-detail-edit-mcptools-edit-form-flex-3">
          <MyIcon
            name={'common/list'}
            w={'20px'}
            color={'primary.600'}
            data-testid="app-detail-edit-mcptools-edit-form-icon-2"
          />
          <FormLabel ml={2} flex={1} data-testid="app-detail-edit-mcptools-edit-form-form-label-2">
            {t('app:MCP_tools_list_with_number', {
              total: toolList.length || 0
            })}
          </FormLabel>
        </Flex>

        <Box mt={3} data-testid="app-detail-edit-mcptools-edit-form-box-2">
          {toolList.map((tool, index) => {
            return (
              <MyBox
                key={tool.name}
                role="group"
                position="relative"
                border={'1px solid'}
                {...(currentTool?.name === tool.name
                  ? {
                      borderRadius: '8px',
                      borderColor: 'primary.600',
                      borderBottomColor: 'primary.600',
                      boxShadow:
                        '0px 4px 4px 0px rgba(19, 51, 107, 0.05), 0px 0px 1px 0px rgba(19, 51, 107, 0.08)'
                    }
                  : {
                      borderRadius: 'none',
                      borderColor: 'transparent',
                      borderBottomColor: 'myGray.150',
                      boxShadow: 'none'
                    })}
                _hover={{
                  borderRadius: '8px',
                  boxShadow:
                    '0px 4px 4px 0px rgba(19, 51, 107, 0.05), 0px 0px 1px 0px rgba(19, 51, 107, 0.08)'
                }}
                cursor={'pointer'}
                onClick={() => {
                  setCurrentTool(tool);
                }}
                data-testid="app-detail-edit-mcptools-edit-form-box-1-1"
              >
                <Flex
                  alignItems={'center'}
                  py={2}
                  px={3}
                  data-testid="app-detail-edit-mcptools-edit-form-flex-4"
                >
                  <Box
                    w={'20px'}
                    fontSize={'14px'}
                    color={'myGray.500'}
                    fontWeight={'medium'}
                    data-testid="app-detail-edit-mcptools-edit-form-box-3"
                  >
                    {index + 1 < 10 ? `0${index + 1}` : index + 1}
                  </Box>
                  <Box
                    maxW={'full'}
                    pl={2}
                    position="relative"
                    width="calc(100% - 30px)"
                    data-testid="app-detail-edit-mcptools-edit-form-box-4"
                  >
                    <Box
                      fontSize={'14px'}
                      color={'myGray.900'}
                      whiteSpace="nowrap"
                      overflow="hidden"
                      textOverflow="ellipsis"
                      data-testid="app-detail-edit-mcptools-edit-form-box-5"
                    >
                      {tool.name}
                    </Box>
                    <Box
                      fontSize={'12px'}
                      color={'myGray.500'}
                      whiteSpace="nowrap"
                      overflow="hidden"
                      textOverflow="ellipsis"
                      data-testid="app-detail-edit-mcptools-edit-form-box-6"
                    >
                      {tool.description || t('app:tools_no_description')}
                    </Box>
                  </Box>
                  <Box flex={1} data-testid="app-detail-edit-mcptools-edit-form-box-7" />
                </Flex>

                <Flex
                  position="absolute"
                  right={3}
                  top="50%"
                  transform="translateY(-50%)"
                  gap={2}
                  display="none"
                  _groupHover={{ display: 'flex' }}
                  background="linear-gradient(90deg, rgba(255,255,255,0) 0%, rgba(255,255,255,1) 15%, rgba(255,255,255,1) 100%)"
                  paddingLeft="20px"
                  data-testid="app-detail-edit-mcptools-edit-form-flex-5"
                >
                  <MyIconButton
                    size={'16px'}
                    icon={'common/detail'}
                    p={2}
                    border={'1px solid'}
                    borderColor={'myGray.250'}
                    hoverBg={'rgba(51, 112, 255, 0.10)'}
                    hoverBorderColor={'primary.300'}
                    tip={t('app:MCP_tools_detail')}
                    onClick={(e) => {
                      e.stopPropagation();
                      setToolDetail(tool);
                    }}
                    data-testid="app-detail-edit-mcptools-edit-form-icon-btn-1"
                  />
                </Flex>
              </MyBox>
            );
          })}
        </Box>
      </Box>

      {toolDetail && (
        <ToolDetailModal
          tool={toolDetail}
          onClose={() => setToolDetail(null)}
          data-testid="app-detail-edit-mcptools-edit-form-tooldetailmodal-modal-1"
        />
      )}
    </>
  );
};

export default React.memo(EditForm);

const ToolDetailModal = ({ tool, onClose }: { tool: McpToolConfigType; onClose: () => void }) => {
  const { t } = useTranslation();
  const appDetail = useContextSelector(AppContext, (v) => v.appDetail);

  return (
    <MyModal
      isOpen={true}
      iconSrc="common/detail"
      iconColor={'primary.600'}
      title={t('app:tool_detail')}
      onClose={onClose}
      w={'530px'}
      data-testid="app-detail-edit-mcptools-edit-form-modal-1"
    >
      <ModalBody data-testid="app-detail-edit-mcptools-edit-form-modal-body-1">
        <Flex
          pb={6}
          borderBottom={'1px solid'}
          borderColor={'myGray.200'}
          alignItems={'flex-start'}
          data-testid="app-detail-edit-mcptools-edit-form-flex-6"
        >
          <Avatar
            src={appDetail.avatar}
            borderRadius={'md'}
            w={'40px'}
            data-testid="app-detail-edit-mcptools-edit-form-avatar-1"
          />
          <Box ml={'14px'} data-testid="app-detail-edit-mcptools-edit-form-box-8">
            <Box
              fontSize={'16px'}
              color={'myGray.900'}
              data-testid="app-detail-edit-mcptools-edit-form-box-9"
            >
              {tool.name}
            </Box>
            <Box
              fontSize={'12px'}
              color={'myGray.500'}
              maxH={'100px'}
              overflow={'auto'}
              data-testid="app-detail-edit-mcptools-edit-form-box-10"
            >
              {tool.description}
            </Box>
          </Box>
        </Flex>

        <Box
          mt={6}
          color={'myGray.900'}
          fontWeight={'medium'}
          data-testid="app-detail-edit-mcptools-edit-form-box-11"
        >
          {t('app:raw_params')}
        </Box>

        <Box mt={3} data-testid="app-detail-edit-mcptools-edit-form-box-12">
          {Object.entries(tool.inputSchema?.properties || {}).map(
            ([paramName, paramInfo]: [string, JsonSchemaPropertiesItemType]) => (
              <Box
                key={paramName}
                py={2}
                borderBottom={'1px solid'}
                borderColor={'myGray.150'}
                data-testid="app-detail-edit-mcptools-edit-form-box-13"
              >
                <Flex alignItems="center" data-testid="app-detail-edit-mcptools-edit-form-flex-7">
                  {tool.inputSchema?.required?.includes(paramName) && (
                    <Box
                      mr={1}
                      color="red.500"
                      data-testid="app-detail-edit-mcptools-edit-form-box-14"
                    >
                      *
                    </Box>
                  )}
                  <Box
                    fontSize="14px"
                    color="myGray.900"
                    data-testid="app-detail-edit-mcptools-edit-form-box-15"
                  >
                    {paramName}
                  </Box>

                  <Box
                    ml={1}
                    fontSize={'12px'}
                    color={'myGray.600'}
                    px={1}
                    bg={'myGray.25'}
                    borderRadius={'sm'}
                    border={'1px solid'}
                    borderColor={'myGray.200'}
                    data-testid="app-detail-edit-mcptools-edit-form-box-16"
                  >
                    {paramInfo.type ||
                      paramInfo.anyOf?.map((item) => item.type).join(',') ||
                      paramInfo.oneOf?.map((item) => item.type).join(',') ||
                      paramInfo.allOf?.map((item) => item.type).join(',') ||
                      'any'}
                  </Box>
                </Flex>

                <Box
                  mt={1}
                  fontSize="13px"
                  color="myGray.600"
                  data-testid="app-detail-edit-mcptools-edit-form-box-17"
                >
                  {paramInfo.description}
                </Box>
              </Box>
            )
          )}
        </Box>
      </ModalBody>
      <ModalFooter data-testid="app-detail-edit-mcptools-edit-form-modal-footer-1">
        <Button
          size={'md'}
          onClick={onClose}
          data-testid="app-detail-edit-mcptools-edit-form-close-btn"
        >
          {t('common:Confirm')}
        </Button>
      </ModalFooter>
    </MyModal>
  );
};
