import { type McpKeyType } from '@fastgpt/global/support/mcp/type';
import MyModal from '@fastgpt/web/components/common/MyModal';
import React, { useState } from 'react';
import { useTranslation } from 'next-i18next';
import { Box, Flex, HStack, ModalBody } from '@chakra-ui/react';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import CopyBox from '@fastgpt/web/components/common/String/CopyBox';
import MyIconButton from '@fastgpt/web/components/common/Icon/button';
import LightRowTabs from '@fastgpt/web/components/common/Tabs/LightRowTabs';

type LinkWay = 'sse' | 'http';

const UsageWay = ({ mcp, onClose }: { mcp: McpKeyType; onClose: () => void }) => {
  const { t } = useTranslation();
  const { feConfigs } = useSystemStore();
  const [linkWay, setLinkWay] = useState<LinkWay>('http');

  const { url, jsonConfig } = (() => {
    if (linkWay === 'http') {
      const baseUrl = feConfigs?.customApiDomain || `${location.origin}/api`;
      const url = `${baseUrl}/mcp/app/${mcp.key}/mcp`;
      const jsonConfig = `{
  "mcpServers": {
    "${feConfigs?.systemTitle}-mcp-${mcp._id}": {
      "url": "${url}"
    }
  }
}`;
      return {
        url,
        jsonConfig
      };
    }

    const url = feConfigs?.mcpServerProxyEndpoint
      ? `${feConfigs?.mcpServerProxyEndpoint}/${mcp.key}/sse`
      : '';
    const jsonConfig = `{
  "mcpServers": {
    "${feConfigs?.systemTitle}-mcp-${mcp._id}": {
      "url": "${url}"
    }
  }
}`;

    return {
      url,
      jsonConfig
    };
  })();

  return (
    <MyModal
      iconSrc="key"
      isOpen
      title={t('dashboard_mcp:usage_way')}
      onClose={onClose}
      data-testid="dashboard-mcp-usage-way-modal-1"
    >
      <ModalBody data-testid="dashboard-mcp-usage-way-modal-body-1">
        <Flex data-testid="dashboard-mcp-usage-way-flex-1">
          <LightRowTabs<LinkWay>
            m={'auto'}
            w={'100%'}
            list={[
              { label: 'Streamable HTTP', value: 'http' },
              { label: 'SSE', value: 'sse' }
            ]}
            value={linkWay}
            onChange={setLinkWay}
          />
        </Flex>
        {url ? (
          <>
            <Box mt={4} data-testid="dashboard-mcp-usage-way-box-1">
              <FormLabel data-testid="dashboard-mcp-usage-way-form-label-1">
                {t('dashboard_mcp:mcp_endpoints')}
              </FormLabel>
              <HStack
                mt={0.5}
                bg={'myGray.50'}
                px={2}
                py={1}
                borderRadius={'md'}
                fontSize={'sm'}
                data-testid="dashboard-mcp-usage-way-hstack-1"
              >
                <Box
                  userSelect={'all'}
                  flex={'1 0 0'}
                  whiteSpace={'pre-wrap'}
                  wordBreak={'break-all'}
                  data-testid="dashboard-mcp-usage-way-box-2"
                >
                  {url}
                </Box>
                <CopyBox value={url} data-testid="dashboard-mcp-usage-way-copybox-box-1">
                  <MyIconButton
                    icon="copy"
                    data-testid="dashboard-mcp-usage-way-myiconbutton-el-1"
                  />
                </CopyBox>
              </HStack>
            </Box>
            <Box mt={4} data-testid="dashboard-mcp-usage-way-box-3">
              <Box
                borderRadius={'md'}
                bg={'myGray.100'}
                overflow={'hidden'}
                fontSize={'sm'}
                data-testid="dashboard-mcp-usage-way-box-4"
              >
                <Flex
                  p={3}
                  bg={'myWhite.500'}
                  border={'base'}
                  borderTopLeftRadius={'md'}
                  borderTopRightRadius={'md'}
                  data-testid="dashboard-mcp-usage-way-flex-2"
                >
                  <Box flex={1} data-testid="dashboard-mcp-usage-way-box-5">
                    {t('dashboard_mcp:mcp_json_config')}
                  </Box>
                  <CopyBox value={jsonConfig} data-testid="dashboard-mcp-usage-way-copybox-box-2">
                    <MyIconButton
                      icon="copy"
                      data-testid="dashboard-mcp-usage-way-myiconbutton-el-2"
                    />
                  </CopyBox>
                </Flex>
                <Box
                  whiteSpace={'pre-wrap'}
                  wordBreak={'break-all'}
                  p={3}
                  overflowX={'auto'}
                  data-testid="dashboard-mcp-usage-way-box-6"
                >
                  {jsonConfig}
                </Box>
              </Box>
            </Box>
          </>
        ) : (
          <Flex
            h={'200px'}
            justifyContent={'center'}
            alignItems={'center'}
            data-testid="dashboard-mcp-usage-way-flex-3"
          >
            {t('dashboard_mcp:not_sse_server')}
          </Flex>
        )}
      </ModalBody>
    </MyModal>
  );
};

export default React.memo(UsageWay);
