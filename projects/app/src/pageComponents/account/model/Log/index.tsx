import { getChannelList, getChannelLog, getLogDetail } from '@/web/core/ai/channel';
import { getSystemModelList } from '@/web/core/ai/config';
import { useUserStore } from '@/web/support/user/useUserStore';
import {
  Table,
  Thead,
  Tbody,
  Tr,
  Th,
  Td,
  TableContainer,
  Box,
  Flex,
  Button,
  HStack,
  ModalBody,
  Grid,
  GridItem,
  type BoxProps
} from '@chakra-ui/react';
import DateRangePicker, {
  type DateRangeType
} from '@fastgpt/web/components/common/DateRangePicker';
import MyBox from '@fastgpt/web/components/common/MyBox';
import MySelect from '@fastgpt/web/components/common/MySelect';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { useScrollPagination } from '@fastgpt/web/hooks/useScrollPagination';
import { addDays } from 'date-fns';
import { useTranslation } from 'next-i18next';
import React, { useCallback, useMemo, useState } from 'react';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { formatTime2YMDHMS } from '@fastgpt/global/common/string/time';
import MyModal from '@fastgpt/web/components/common/MyModal';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import SearchInput from '@fastgpt/web/components/common/Input/SearchInput';
import type { ChannelLogListItemType } from '@/global/aiproxy/type';
import { useSystemStore } from '@/web/common/system/useSystemStore';

type LogDetailType = Omit<ChannelLogListItemType, 'model' | 'request_at'> & {
  channelName: string | number;
  model: React.JSX.Element;
  duration: number;
  request_at: string;

  retry_times?: number;
  content?: string;
  request_body?: string;
  response_body?: string;
};
const ChannelLog = () => {
  const { t, i18n } = useTranslation();
  const { userInfo } = useUserStore();
  const { getModelProvider } = useSystemStore();

  const isRoot = userInfo?.username === 'root';
  const [filterProps, setFilterProps] = useState<{
    request_id?: string;
    channelId?: string;
    model?: string;
    code_type: 'all' | 'success' | 'error';
    dateRange: DateRangeType;
  }>({
    request_id: '',
    code_type: 'all',
    dateRange: {
      from: (() => {
        const today = addDays(new Date(), -1);
        today.setHours(0, 0, 0, 0);
        return today;
      })(),
      to: (() => {
        const today = new Date();
        today.setHours(23, 59, 59, 999);
        return today;
      })()
    }
  });

  const { data: channelList = [] } = useRequest(
    async () => {
      const res = await getChannelList().then((res) =>
        res.map((item) => ({
          label: item.name,
          value: `${item.id}`
        }))
      );
      return [
        {
          label: t('common:All'),
          value: ''
        },
        ...res
      ];
    },
    {
      manual: false
    }
  );

  const { data: systemModelList = [] } = useRequest(getSystemModelList, {
    manual: false
  });
  const modelList = useMemo(() => {
    const res = systemModelList
      .map((item) => {
        const provider = getModelProvider(item.provider, i18n.language);

        return {
          order: provider.order,
          icon: provider.avatar,
          label: item.model,
          value: item.model
        };
      })
      .sort((a, b) => a.order - b.order);
    return [
      {
        label: t('common:All'),
        value: ''
      },
      ...res
    ];
  }, [getModelProvider, i18n.language, systemModelList, t]);

  const { data, isLoading, ScrollData } = useScrollPagination(getChannelLog, {
    pageSize: 20,
    refreshDeps: [filterProps],
    params: {
      request_id: filterProps.request_id,
      channel: filterProps.channelId,
      model_name: filterProps.model,
      code_type: filterProps.code_type,
      start_timestamp: filterProps.dateRange.from?.getTime() || 0,
      end_timestamp: filterProps.dateRange.to?.getTime() || 0
    }
  });

  const formatData = useMemo<LogDetailType[]>(() => {
    return data.map((item) => {
      const duration = item.created_at - item.request_at;
      const durationSecond = duration / 1000;

      const channelName = channelList.find((channel) => channel.value === `${item.channel}`)?.label;

      const model = systemModelList.find((model) => model.model === item.model);
      const provider = getModelProvider(model?.provider, i18n.language);

      return {
        ...item,
        channelName: channelName || item.channel,
        model: (
          <HStack data-testid="account-model-log-index-hstack-1">
            <MyIcon
              name={provider?.avatar as any}
              w={'1rem'}
              data-testid="account-model-log-index-icon-1"
            />
            <Box data-testid="account-model-log-index-box-1">{model?.model}</Box>
          </HStack>
        ),
        duration: durationSecond,
        request_at: formatTime2YMDHMS(item.request_at),
        ttfb_milliseconds: item.ttfb_milliseconds ? item.ttfb_milliseconds / 1000 : 0
      };
    });
  }, [channelList, data, getModelProvider, i18n.language, systemModelList]);

  const [logDetail, setLogDetail] = useState<LogDetailType>();

  return (
    <>
      <Flex
        alignItems={'center'}
        gap={2}
        mb={4}
        flexWrap={'nowrap'}
        data-testid="account-model-log-index-flex-1"
      >
        <DateRangePicker
          h={'36px'}
          defaultDate={filterProps.dateRange}
          dateRange={filterProps.dateRange}
          onSuccess={(e) => setFilterProps({ ...filterProps, dateRange: e })}
          data-testid="account-model-log-index-daterangepicker-el-1"
        />
        <MySelect<string>
          h={'36px'}
          isSearch
          formLabel={t('account_model:channel_name')}
          w={'180px'}
          fontWeight={'normal'}
          list={channelList}
          placeholder={t('account_model:select_channel')}
          value={filterProps.channelId}
          onChange={(val) => setFilterProps({ ...filterProps, channelId: val })}
        />
        <MySelect<string>
          h={'36px'}
          isSearch
          formLabel={t('account_model:model_name')}
          w={'200px'}
          fontWeight={'normal'}
          list={modelList}
          placeholder={t('account_model:select_model')}
          value={filterProps.model}
          onChange={(val) => setFilterProps({ ...filterProps, model: val })}
        />
        <MySelect<'all' | 'success' | 'error'>
          h={'36px'}
          formLabel={t('account_model:log_status')}
          w={'150px'}
          fontWeight={'normal'}
          list={[
            { label: t('common:All'), value: 'all' },
            { label: t('common:Success'), value: 'success' },
            { label: t('common:failed'), value: 'error' }
          ]}
          value={filterProps.code_type}
          onChange={(val) => setFilterProps({ ...filterProps, code_type: val })}
        />
        {isRoot && (
          <>
            <Box flex={1} data-testid="account-model-log-index-box-2" />
            <Box flex={'0 0 200px'} data-testid="account-model-log-index-box-3">
              <SearchInput
                h={'36px'}
                placeholder={t('account_model:log_request_id_search')}
                defaultValue={filterProps.request_id}
                onBlur={(e) => setFilterProps({ ...filterProps, request_id: e.target.value })}
                data-testid="account-model-log-index-search-1"
              />
            </Box>
          </>
        )}
      </Flex>
      <MyBox
        flex={'1 0 0'}
        h={0}
        isLoading={isLoading}
        data-testid="account-model-log-index-box-1-1"
      >
        <ScrollData h={'100%'} data-testid="account-model-log-index-scroll-data-1">
          <TableContainer fontSize={'sm'} data-testid="account-model-log-index-table-container-1">
            <Table data-testid="account-model-log-index-table-1">
              <Thead data-testid="account-model-log-index-thead-1">
                <Tr data-testid="account-model-log-index-tr-1">
                  <Th data-testid="account-model-log-index-th-1">
                    {t('account_model:channel_name')}
                  </Th>
                  <Th data-testid="account-model-log-index-th-2">{t('account_model:model')}</Th>
                  <Th data-testid="account-model-log-index-th-3">
                    {t('account_model:model_tokens')}
                  </Th>
                  <Th data-testid="account-model-log-index-th-4">{t('account_model:duration')}</Th>
                  <Th data-testid="account-model-log-index-th-5">
                    {t('account_model:channel_status')}
                  </Th>
                  <Th data-testid="account-model-log-index-th-6">
                    {t('account_model:request_at')}
                  </Th>
                  <Th data-testid="account-model-log-index-th-7"></Th>
                </Tr>
              </Thead>
              <Tbody data-testid="account-model-log-index-tbody-1">
                {formatData.map((item, index) => (
                  <Tr key={index} data-testid="account-model-log-index-tr-2">
                    <Td data-testid="account-model-log-index-td-1">{item.channelName}</Td>
                    <Td data-testid="account-model-log-index-td-2">{item.model}</Td>
                    <Td data-testid="account-model-log-index-td-3">
                      {item.usage?.input_tokens} / {item.usage?.output_tokens}
                    </Td>
                    <Td
                      color={item.duration > 10 ? 'red.600' : ''}
                      data-testid="account-model-log-index-td-4"
                    >
                      {item.duration.toFixed(2)}s
                    </Td>
                    <Td
                      color={item.code === 200 ? 'green.600' : 'red.600'}
                      data-testid="account-model-log-index-td-5"
                    >
                      {item.code}
                      {item.content && (
                        <QuestionTip
                          label={item.content}
                          data-testid="account-model-log-index-question-tip-1"
                        />
                      )}
                    </Td>
                    <Td data-testid="account-model-log-index-td-6">{item.request_at}</Td>
                    <Td data-testid="account-model-log-index-td-7">
                      <Button
                        leftIcon={
                          <MyIcon
                            name={'menu'}
                            w={'1rem'}
                            data-testid="account-model-log-index-icon-2"
                          />
                        }
                        size={'sm'}
                        variant={'outline'}
                        onClick={() => setLogDetail(item)}
                        data-testid="account-model-log-index-btn-1"
                      >
                        {t('account_model:detail')}
                      </Button>
                    </Td>
                  </Tr>
                ))}
              </Tbody>
            </Table>
          </TableContainer>
        </ScrollData>
      </MyBox>

      {!!logDetail && (
        <LogDetail
          data={logDetail}
          onClose={() => setLogDetail(undefined)}
          data-testid="account-model-log-index-logdetail-el-1"
        />
      )}
    </>
  );
};

export default ChannelLog;

const LogDetail = ({ data, onClose }: { data: LogDetailType; onClose: () => void }) => {
  const { t } = useTranslation();
  const { data: detailData } = useRequest(
    async () => {
      if (data.code === 200) return data;
      try {
        const res = await getLogDetail(data.id);
        return {
          ...res,
          ...data
        };
      } catch (error) {
        return data;
      }
    },
    {
      manual: false
    }
  );

  const Title = useCallback(({ children, ...props }: { children: React.ReactNode } & BoxProps) => {
    return (
      <Box
        bg={'myGray.50'}
        color="myGray.900 "
        borderRight={'base'}
        p={3}
        flex={'0 0 100px'}
        {...props}
        data-testid="account-model-log-index-box-4"
      >
        {children}
      </Box>
    );
  }, []);
  const Container = useCallback(
    ({ children, ...props }: { children: React.ReactNode } & BoxProps) => {
      return (
        <Box p={3} flex={1} {...props} data-testid="account-model-log-index-box-5">
          {children}
        </Box>
      );
    },
    []
  );

  return (
    <MyModal
      isOpen
      iconSrc="support/bill/payRecordLight"
      title={t('account_model:log_detail')}
      onClose={onClose}
      maxW={['90vw', '800px']}
      w={'100%'}
      data-testid="account-model-log-index-modal-1"
    >
      {detailData && (
        <ModalBody data-testid="account-model-log-index-modal-body-1">
          {/* 基本信息表格 */}
          <Grid
            templateColumns="repeat(2, 1fr)"
            gap={0}
            borderWidth="1px"
            borderRadius="md"
            fontSize={'sm'}
            overflow={'hidden'}
            data-testid="account-model-log-index-grid-1"
          >
            {/* 第一行 */}
            <GridItem
              display={'flex'}
              borderBottomWidth="1px"
              borderRightWidth="1px"
              data-testid="account-model-log-index-grid-item-1"
            >
              <Title data-testid="account-model-log-index-title-1">Request ID</Title>
              <Container data-testid="account-model-log-index-container-1">
                {detailData?.request_id}
              </Container>
            </GridItem>
            <GridItem
              display={'flex'}
              borderBottomWidth="1px"
              data-testid="account-model-log-index-grid-item-2"
            >
              <Title data-testid="account-model-log-index-title-2">Request IP</Title>
              <Container data-testid="account-model-log-index-container-2">
                {detailData?.ip}
              </Container>
            </GridItem>
            <GridItem
              display={'flex'}
              borderBottomWidth="1px"
              borderRightWidth="1px"
              data-testid="account-model-log-index-grid-item-3"
            >
              <Title data-testid="account-model-log-index-title-3">
                {t('account_model:channel_status')}
              </Title>
              <Container
                color={detailData.code === 200 ? 'green.600' : 'red.600'}
                data-testid="account-model-log-index-container-3"
              >
                {detailData?.code}
              </Container>
            </GridItem>
            <GridItem
              display={'flex'}
              borderBottomWidth="1px"
              data-testid="account-model-log-index-grid-item-4"
            >
              <Title data-testid="account-model-log-index-title-4">Endpoint</Title>
              <Container data-testid="account-model-log-index-container-4">
                {detailData?.endpoint}
              </Container>
            </GridItem>
            <GridItem
              display={'flex'}
              borderBottomWidth="1px"
              borderRightWidth="1px"
              data-testid="account-model-log-index-grid-item-5"
            >
              <Title data-testid="account-model-log-index-title-5">
                {t('account_model:channel_name')}
              </Title>
              <Container data-testid="account-model-log-index-container-5">
                {detailData?.channelName}
              </Container>
            </GridItem>
            <GridItem
              display={'flex'}
              borderBottomWidth="1px"
              data-testid="account-model-log-index-grid-item-6"
            >
              <Title data-testid="account-model-log-index-title-6">
                {t('account_model:model')}
              </Title>
              <Container data-testid="account-model-log-index-container-6">
                {detailData?.model}
              </Container>
            </GridItem>
            <GridItem
              display={'flex'}
              borderBottomWidth="1px"
              borderRightWidth="1px"
              data-testid="account-model-log-index-grid-item-7"
            >
              <Title data-testid="account-model-log-index-title-7">
                {t('account_model:request_at')}
              </Title>
              <Container data-testid="account-model-log-index-container-7">
                {detailData?.request_at}
              </Container>
            </GridItem>
            <GridItem
              display={'flex'}
              borderBottomWidth="1px"
              data-testid="account-model-log-index-grid-item-8"
            >
              <Title data-testid="account-model-log-index-title-8">
                {t('account_model:duration')}
              </Title>
              <Container data-testid="account-model-log-index-container-8">
                {detailData?.duration.toFixed(2)}s
              </Container>
            </GridItem>
            <GridItem
              display={'flex'}
              borderBottomWidth="1px"
              borderRightWidth="1px"
              data-testid="account-model-log-index-grid-item-9"
            >
              <Title flex={'0 0 150px'} data-testid="account-model-log-index-title-9">
                {t('account_model:model_ttfb_time')}
              </Title>
              <Container data-testid="account-model-log-index-container-9">
                {detailData.ttfb_milliseconds ? `${detailData.ttfb_milliseconds}ms` : '-'}
              </Container>
            </GridItem>
            <GridItem
              display={'flex'}
              borderBottomWidth="1px"
              data-testid="account-model-log-index-grid-item-10"
            >
              <Title flex={'0 0 150px'} data-testid="account-model-log-index-title-10">
                {t('account_model:model_tokens')}
              </Title>
              <Container data-testid="account-model-log-index-container-10">
                {detailData?.usage?.input_tokens} / {detailData?.usage?.output_tokens}
              </Container>
            </GridItem>
            {detailData?.retry_times !== undefined && (
              <GridItem
                display={'flex'}
                borderBottomWidth="1px"
                colSpan={2}
                data-testid="account-model-log-index-grid-item-11"
              >
                <Title data-testid="account-model-log-index-title-11">
                  {t('account_model:retry_times')}
                </Title>
                <Container data-testid="account-model-log-index-container-11">
                  {detailData?.retry_times}
                </Container>
              </GridItem>
            )}
            {detailData?.content && (
              <GridItem
                display={'flex'}
                borderBottomWidth="1px"
                colSpan={2}
                data-testid="account-model-log-index-grid-item-12"
              >
                <Title data-testid="account-model-log-index-title-12">Content</Title>
                <Container data-testid="account-model-log-index-container-12">
                  {detailData?.content}
                </Container>
              </GridItem>
            )}
            {detailData?.request_body && (
              <GridItem
                display={'flex'}
                borderBottomWidth="1px"
                colSpan={2}
                data-testid="account-model-log-index-grid-item-13"
              >
                <Title data-testid="account-model-log-index-title-13">Request Body</Title>
                <Container userSelect={'all'} data-testid="account-model-log-index-container-13">
                  {detailData?.request_body}
                </Container>
              </GridItem>
            )}
            {detailData?.response_body && (
              <GridItem
                display={'flex'}
                colSpan={2}
                data-testid="account-model-log-index-grid-item-14"
              >
                <Title data-testid="account-model-log-index-title-14">Response Body</Title>
                <Container data-testid="account-model-log-index-container-14">
                  {detailData?.response_body}
                </Container>
              </GridItem>
            )}
          </Grid>
        </ModalBody>
      )}
    </MyModal>
  );
};
