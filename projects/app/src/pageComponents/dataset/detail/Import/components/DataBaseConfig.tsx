/**
 * @file 数据库 - 数据配置
 */
import React, { useMemo, useState } from 'react';
import {
  Box,
  Button,
  Flex,
  VStack,
  HStack,
  Text,
  Checkbox,
  Switch,
  Table,
  Thead,
  Tbody,
  Tr,
  Th,
  Td,
  TableContainer,
  Divider,
  Alert,
  UnorderedList,
  ListItem,
  Center,
  Link,
  useTheme
} from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';
import { useForm } from 'react-hook-form';
import MyIcon from '@fastgpt/web/components/common/Icon';
import MyInput from '@/components/MyInput';
import { DatasetImportContext } from '../Context';
import { useContextSelector } from 'use-context-selector';
import { useDataBaseConfig } from './hooks/useDataBaseConfig';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import IconTip from '@fastgpt/web/components/common/MyTooltip/IconTip';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import { StatusEnum } from './hooks/utils';
import type { CurrentTableFormData } from './hooks/utils';
import MyBox from '@fastgpt/web/components/common/MyBox';
import MyTag from '@fastgpt/web/components/common/Tag/index';
import EmptyTip from '@fastgpt/web/components/common/EmptyTip';

const DataBaseConfig = () => {
  const { t } = useTranslation();
  const isEditMode = useContextSelector(DatasetImportContext, (v) => v.isEditMode);
  const datasetId = useContextSelector(DatasetImportContext, (v) => v.datasetId);

  const {
    register,
    getValues,
    setValue,
    handleSubmit,
    watch,
    reset,
    formState: { errors }
  } = useForm<CurrentTableFormData>({
    defaultValues: {
      description: '',
      columns: []
    }
  });

  const {
    currentTable,
    tableInfos,
    loading,
    isSubmitting,
    problematicTableNames,
    handleTableSelect,
    handleChangeTab,
    handleColumnToggle,
    onSubmit,
    currentTableColumnChanges,
    tableChangeSummary
  } = useDataBaseConfig(datasetId, isEditMode, { getValues, setValue, watch, reset });

  const [searchColumn, setSearchColumn] = useState('');
  const [searchTable, setSearchTable] = useState('');
  const theme = useTheme();

  // 计算属性
  const isOnlyRead = useMemo(() => {
    return !currentTable?.enabled;
  }, [currentTable?.enabled]);

  const showColumns = useMemo(() => {
    if (!currentTable) return [];
    return currentTable.columns.filter(
      (v) =>
        v.status !== StatusEnum.delete && (!searchColumn || v.columnName.includes(searchColumn))
    );
  }, [searchColumn, currentTable]);

  const showTables = useMemo(() => {
    return tableInfos.filter(
      (tableInfo) =>
        tableInfo.tableData.status !== StatusEnum.delete &&
        (!searchTable || tableInfo.tableData.tableName.includes(searchTable))
    );
  }, [searchTable, tableInfos]);

  if (loading) {
    return (
      <MyBox
        h="400px"
        isLoading={loading}
        data-testid="dataset-detail-import-components-data-base-config-box-1"
      ></MyBox>
    );
  }

  if (!currentTable) {
    return (
      <Flex
        px={7}
        flexDirection={'column'}
        h="100%"
        data-testid="dataset-detail-import-components-data-base-config-flex-1"
      >
        <Flex
          flex={'1 0 0'}
          gap={4}
          minH={0}
          h={0}
          alignItems={'center'}
          data-testid="dataset-detail-import-components-data-base-config-flex-2"
        >
          <EmptyTip
            flex={1}
            text={t('dataset:no_data_in_database')}
            data-testid="dataset-detail-import-components-data-base-config-empty-tip-"
          />
        </Flex>
        <Flex
          justify="flex-end"
          mt={8}
          data-testid="dataset-detail-import-components-data-base-config-flex-3"
        >
          <Button
            colorScheme="blue"
            disabled={true}
            px={8}
            size="md"
            data-testid="dataset-detail-import-components-data-base-config-button-el-"
          >
            {t('dataset:confirm')}
          </Button>
        </Flex>
      </Flex>
    );
  }

  const getTableBanner = () => {
    if (!(isEditMode && tableChangeSummary.hasBannerTip)) return '';
    const { modifiedTables, deletedTables } = tableChangeSummary;
    if (modifiedTables?.count > 0 && deletedTables?.count > 0) {
      return (
        <>
          <Text data-testid="dataset-detail-import-components-data-base-config-text-1">
            {t('dataset:tables_with_column_changes', {
              modifiedTablesCount: modifiedTables.count
            })}
          </Text>
          <MyTooltip
            label={
              <>
                {deletedTables.tableNames.map((v) => (
                  <Text
                    color={'gray.900'}
                    key={v}
                    data-testid="dataset-detail-import-components-data-base-config-text-2"
                  >
                    {v}
                  </Text>
                ))}
              </>
            }
          >
            <Link
              mx={'4px'}
              color={'primary.600'}
              data-testid="dataset-detail-import-components-data-base-config-link-1"
            >
              {deletedTables.count}
            </Link>
          </MyTooltip>
          {t('dataset:tables_no_longer_exist_comma')}
        </>
      );
    }
    if (modifiedTables?.count > 0) {
      return (
        <>
          <Text data-testid="dataset-detail-import-components-data-base-config-text-3">
            {t('dataset:tables_with_column_changes', {
              modifiedTablesCount: modifiedTables.count
            })}
          </Text>
        </>
      );
    }
    if (deletedTables?.count > 0) {
      return (
        <>
          {t('dataset:found')}
          <MyTooltip
            label={
              <>
                {deletedTables.tableNames.map((v) => (
                  <Text
                    color={'gray.900'}
                    key={v}
                    data-testid="dataset-detail-import-components-data-base-config-text-4"
                  >
                    {v}
                  </Text>
                ))}
              </>
            }
          >
            <Link
              mx={'4px'}
              color={'primary.600'}
              data-testid="dataset-detail-import-components-data-base-config-link-2"
            >
              {deletedTables.count}
            </Link>
          </MyTooltip>
          {t('dataset:tables_no_longer_exist_comma')}
        </>
      );
    }
  };

  return (
    <Flex
      px={7}
      flexDirection={'column'}
      h="100%"
      data-testid="dataset-detail-import-components-data-base-config-flex-4"
    >
      {/* Edit Mode Warning Banner */}
      {isEditMode && tableChangeSummary.hasBannerTip && (
        <Alert
          bgColor={'yellow.50'}
          borderRadius="md"
          mb={4}
          color={'myGray.600'}
          data-testid="dataset-detail-import-components-data-base-config-alert-el-1"
        >
          <Flex
            alignItems={'center'}
            fontSize="sm"
            data-testid="dataset-detail-import-components-data-base-config-flex-5"
          >
            <MyIcon
              name="common/info"
              w={4}
              h={4}
              color={'yellow.500'}
              mr={2}
              data-testid="dataset-detail-import-components-data-base-config-commoninfo"
            />
            <Text data-testid="dataset-detail-import-components-data-base-config-text-5">
              {t('dataset:data_source_refreshed')}
            </Text>
            {getTableBanner()}
            <Text data-testid="dataset-detail-import-components-data-base-config-text-6">
              {t('dataset:please_check_latest_data')}
            </Text>
          </Flex>
        </Alert>
      )}

      {!isEditMode && (
        <Flex
          fontSize="14px"
          fontWeight="medium"
          color="myGray.600"
          mb={1}
          data-testid="dataset-detail-import-components-data-base-config-flex-6"
        >
          {t('dataset:database_config_title')}
        </Flex>
      )}

      <Flex
        flex={'1 0 0'}
        gap={4}
        minH={0}
        h={0}
        data-testid="dataset-detail-import-components-data-base-config-flex-7"
      >
        {/* Left Panel - Table Selection */}
        <Flex
          w="300px"
          bg="myGray.50"
          flexDirection={'column'}
          h="100%"
          align="stretch"
          p={1}
          border={theme.borders.sm}
          borderRadius="sm"
          data-testid="dataset-detail-import-components-data-base-config-flex-8"
        >
          {/* Search Tables */}
          <Box data-testid="dataset-detail-import-components-data-base-config-box-1-1">
            <MyInput
              flex={1}
              placeholder={t('dataset:search_tables')}
              value={searchTable}
              onChange={(e) => setSearchTable(e.target.value)}
              bg="white"
              size="sm"
              leftIcon={
                <MyIcon
                  name="common/searchLight"
                  position={'absolute'}
                  w={'16px'}
                  color={'myGray.500'}
                  data-testid="dataset-detail-import-components-data-base-config-commonsear"
                />
              }
            />
          </Box>
          <Divider
            orientation="horizontal"
            mb={1}
            mt={1}
            data-testid="dataset-detail-import-components-data-base-config-divider-1"
          />
          {/* Table List */}
          <Flex
            flex={1}
            minH={0}
            h={0}
            data-testid="dataset-detail-import-components-data-base-config-flex-9"
          >
            <VStack
              w="100%"
              spacing={2}
              align="stretch"
              overflowY="auto"
              data-testid="dataset-detail-import-components-data-base-config-vstack-1"
            >
              {showTables.map((tableInfo) => {
                const originalIndex = tableInfos.findIndex(
                  (info) => info.tableData.tableName === tableInfo.tableData.tableName
                );
                return (
                  <HStack
                    key={tableInfo.tableData.tableName}
                    py={1}
                    px={3}
                    boxShadow={tableInfo.isCurrentTable ? '2' : '0'}
                    color={tableInfo.isCurrentTable ? 'blue.500' : 'black'}
                    bg={tableInfo.isCurrentTable ? 'white' : 'myGray.50'}
                    borderRadius="sm"
                    onClick={() => handleChangeTab(originalIndex)}
                    cursor="pointer"
                    data-testid="dataset-detail-import-components-data-base-config-hstack-1"
                  >
                    <Checkbox
                      isChecked={tableInfo.tableData.enabled}
                      colorScheme="blue"
                      onChange={() => handleTableSelect(originalIndex)}
                      data-testid="dataset-detail-import-components-data-base-config-checkbox-1"
                    >
                      <HStack
                        spacing={1}
                        data-testid="dataset-detail-import-components-data-base-config-hstack-2"
                      >
                        <MyTooltip
                          label={tableInfo.tableData.tableName}
                          shouldWrapChildren={false}
                          data-testid="dataset-detail-import-components-data-base-config-tooltip-1"
                        >
                          <Text
                            className={'textEllipsis'}
                            maxW="180px"
                            data-testid="dataset-detail-import-components-data-base-config-text-7"
                          >
                            {tableInfo.tableData.tableName}
                          </Text>
                        </MyTooltip>
                      </HStack>
                    </Checkbox>
                    <Box
                      ml="auto"
                      data-testid="dataset-detail-import-components-data-base-config-box-2"
                    >
                      {problematicTableNames.includes(tableInfo.tableData.tableName) && (
                        <MyTooltip
                          label={t('dataset:has_unfilled_content')}
                          data-testid="dataset-detail-import-components-data-base-config-tooltip-2"
                        >
                          <IconTip
                            iconSrc="common/error"
                            w={4}
                            h={4}
                            color="red.500"
                            data-testid="dataset-detail-import-components-data-base-config-icontip-ic"
                          />
                        </MyTooltip>
                      )}
                      {tableInfo.tableData.hasColumnChanges && (
                        <MyTooltip
                          label={t('dataset:has_column_changes')}
                          data-testid="dataset-detail-import-components-data-base-config-tooltip-3"
                        >
                          <IconTip
                            ml={1}
                            iconSrc="common/info"
                            w={4}
                            h={4}
                            color="yellow.500"
                            data-testid="dataset-detail-import-components-data-base-config-icont-2"
                          />
                        </MyTooltip>
                      )}
                    </Box>
                  </HStack>
                );
              })}
            </VStack>
          </Flex>
        </Flex>

        {/* Right Panel - Configuration */}
        <Flex
          border={theme.borders.sm}
          borderRadius={'md'}
          flex={1}
          bg="myGray.50"
          py={4}
          px={7}
          flexDirection="column"
          data-testid="dataset-detail-import-components-data-base-config-flex-10"
        >
          {currentTableColumnChanges.hasColumnChanges && (
            <Alert
              bgColor={'yellow.50'}
              borderRadius="md"
              mb={4}
              color={'myGray.600'}
              data-testid="dataset-detail-import-components-data-base-config-alert-el-2"
            >
              <Flex
                alignItems={'center'}
                fontSize="sm"
                data-testid="dataset-detail-import-components-data-base-config-flex-11"
              >
                <MyIcon
                  name="common/info"
                  w={4}
                  h={4}
                  mr={2}
                  color={'yellow.500'}
                  data-testid="dataset-detail-import-components-data-base-config-commo-2"
                />
                <Text data-testid="dataset-detail-import-components-data-base-config-text-8">
                  {t('dataset:found')}
                </Text>
                {currentTableColumnChanges.addedColumns.count > 0 && (
                  <>
                    <Text
                      mx={'4px'}
                      data-testid="dataset-detail-import-components-data-base-config-text-9"
                    >
                      {currentTableColumnChanges.addedColumns.count}
                    </Text>
                    <Text data-testid="dataset-detail-import-components-data-base-config-text-10">
                      {t('dataset:new_columns_added_disabled')}
                    </Text>
                  </>
                )}
                {currentTableColumnChanges.deletedColumns.count > 0 && (
                  <Text data-testid="dataset-detail-import-components-data-base-config-text-11">
                    <MyTooltip
                      label={
                        <>
                          {currentTableColumnChanges.deletedColumns.columnNames.map((v) => (
                            <Text
                              key={v}
                              data-testid="dataset-detail-import-components-data-base-config-text-12"
                            >
                              {v}
                            </Text>
                          ))}
                        </>
                      }
                    >
                      <Link
                        mr={'4px'}
                        ml={currentTableColumnChanges.addedColumns.count > 0 ? '0px' : '4px'}
                        color={'primary.600'}
                        data-testid="dataset-detail-import-components-data-base-config-link-3"
                      >
                        {currentTableColumnChanges.deletedColumns.count}
                      </Link>
                    </MyTooltip>
                    {t('dataset:columns_no_longer_exist')}
                  </Text>
                )}
                <Text data-testid="dataset-detail-import-components-data-base-config-text-13">
                  {t('dataset:please_check_latest_data')}
                </Text>
              </Flex>
            </Alert>
          )}
          {/* Table Description */}
          <Box mb={4} data-testid="dataset-detail-import-components-data-base-config-box-3">
            <FormLabel
              required
              color="myGray.900"
              mb={1}
              display={'flex'}
              alignItems={'center'}
              data-testid="dataset-detail-import-components-data-base-config-form-label"
            >
              <Text data-testid="dataset-detail-import-components-data-base-config-text-14">
                {t('dataset:table_description')}
              </Text>
              <QuestionTip
                label={
                  <UnorderedList data-testid="dataset-detail-import-components-data-base-config-unorderedl">
                    <ListItem data-testid="dataset-detail-import-components-data-base-config-listitem-l">
                      {t('dataset:database_table_desc_tip')}
                    </ListItem>
                    <ListItem data-testid="dataset-detail-import-components-data-base-config-listi-2">
                      {t('dataset:default_table_desc_tip')}
                    </ListItem>
                  </UnorderedList>
                }
                data-testid="dataset-detail-import-components-data-base-config-question-t"
              />
            </FormLabel>
            <Box flex={1} data-testid="dataset-detail-import-components-data-base-config-box-4">
              <MyInput
                {...register('description', {
                  required: currentTable?.enabled ? true : false,
                  validate: (value) => {
                    if (!currentTable?.enabled) return true;
                    return value?.trim() ? true : false;
                  }
                })}
                bg="white"
                w={'100%'}
                isDisabled={isOnlyRead}
                data-testid="dataset-detail-import-components-data-base-config-myinput-in"
              />
            </Box>
          </Box>
          <Box
            display="flex"
            alignItems="center"
            justifyContent="space-between"
            mb={4}
            data-testid="dataset-detail-import-components-data-base-config-box-5"
          >
            <FormLabel
              required
              color="myGray.900"
              data-testid="dataset-detail-import-components-data-base-config-form--2"
            >
              <Text data-testid="dataset-detail-import-components-data-base-config-text-15">
                {t('dataset:column_configuration')}
              </Text>
            </FormLabel>
            <Flex data-testid="dataset-detail-import-components-data-base-config-flex-12">
              <MyInput
                maxW={'250px'}
                flex={1}
                size={'sm'}
                bg="white"
                placeholder={t('dataset:search_columns')}
                value={searchColumn}
                leftIcon={
                  <MyIcon
                    name="common/searchLight"
                    position={'absolute'}
                    w={'16px'}
                    color={'myGray.500'}
                    data-testid="dataset-detail-import-components-data-base-config-commo-3"
                  />
                }
                onChange={(e) => setSearchColumn(e.target.value)}
              />
            </Flex>
          </Box>

          {/* Columns Table */}
          <Box
            flex={1}
            overflow="hidden"
            data-testid="dataset-detail-import-components-data-base-config-box-6"
          >
            <TableContainer
              h="100%"
              overflowY="auto"
              data-testid="dataset-detail-import-components-data-base-config-table-cont"
            >
              <Table
                variant={'simple'}
                draggable={false}
                data-testid="dataset-detail-import-components-data-base-config-table-1"
              >
                <Thead data-testid="dataset-detail-import-components-data-base-config-thead-1">
                  <Tr data-testid="dataset-detail-import-components-data-base-config-tr-1">
                    <Th
                      py={4}
                      w="200px"
                      data-testid="dataset-detail-import-components-data-base-config-th-1"
                    >
                      {t('dataset:column_name')}
                    </Th>
                    <Th
                      py={4}
                      w="120px"
                      data-testid="dataset-detail-import-components-data-base-config-th-2"
                    >
                      {t('dataset:column_type')}
                    </Th>
                    <Th py={4} data-testid="dataset-detail-import-components-data-base-config-th-3">
                      <HStack
                        gap={0}
                        data-testid="dataset-detail-import-components-data-base-config-hstack-3"
                      >
                        <FormLabel
                          required
                          color="myGray.900"
                          data-testid="dataset-detail-import-components-data-base-config-form--3"
                        >
                          <Text data-testid="dataset-detail-import-components-data-base-config-text-16">
                            {t('dataset:column_description')}
                          </Text>
                        </FormLabel>
                        <QuestionTip
                          label={
                            <UnorderedList data-testid="dataset-detail-import-components-data-base-config-unord-2">
                              <ListItem data-testid="dataset-detail-import-components-data-base-config-listi-3">
                                {t('dataset:column_desc_accuracy_tip')}
                              </ListItem>
                              <ListItem data-testid="dataset-detail-import-components-data-base-config-listi-4">
                                {t('dataset:default_table_desc_tip')}
                              </ListItem>
                            </UnorderedList>
                          }
                          data-testid="dataset-detail-import-components-data-base-config-quest-2"
                        />
                      </HStack>
                    </Th>
                    <Th py={4} data-testid="dataset-detail-import-components-data-base-config-th-4">
                      <HStack
                        gap={0}
                        data-testid="dataset-detail-import-components-data-base-config-hstack-4"
                      >
                        <Text data-testid="dataset-detail-import-components-data-base-config-text-17">
                          {t('dataset:column_enabled')}
                        </Text>
                        <QuestionTip
                          label={<>{t('dataset:column_enabled_tip')}</>}
                          data-testid="dataset-detail-import-components-data-base-config-quest-3"
                        />
                      </HStack>
                    </Th>
                  </Tr>
                </Thead>
                <Tbody data-testid="dataset-detail-import-components-data-base-config-tbody-1">
                  {showColumns.map((column) => {
                    const originalIndex = getValues('columns').findIndex(
                      (c) => c?.columnName === column.columnName
                    );
                    return (
                      <Tr
                        key={column.columnName}
                        borderRadius="0"
                        _hover={{ bg: 'myGray.50' }}
                        data-testid="dataset-detail-import-components-data-base-config-tr-2"
                      >
                        <Td
                          maxW={'200'}
                          bg="white"
                          data-testid="dataset-detail-import-components-data-base-config-td-1"
                        >
                          {column.status === StatusEnum.add ? (
                            <Flex data-testid="dataset-detail-import-components-data-base-config-flex-13">
                              <MyTooltip
                                label={column.columnName}
                                shouldWrapChildren={false}
                                data-testid="dataset-detail-import-components-data-base-config-tooltip-4"
                              >
                                <Text
                                  className={'textEllipsis'}
                                  maxW={'170px'}
                                  data-testid="dataset-detail-import-components-data-base-config-text-18"
                                >
                                  {column.columnName}
                                </Text>
                              </MyTooltip>
                              <MyTag
                                ml={2}
                                colorSchema="red"
                                borderRadius={'33px'}
                                data-testid="dataset-detail-import-components-data-base-config-tag-1"
                              >
                                new
                              </MyTag>
                            </Flex>
                          ) : (
                            <MyTooltip
                              label={column.columnName}
                              shouldWrapChildren={false}
                              data-testid="dataset-detail-import-components-data-base-config-tooltip-5"
                            >
                              <Text
                                className={'textEllipsis'}
                                maxW={'170px'}
                                data-testid="dataset-detail-import-components-data-base-config-text-19"
                              >
                                {column.columnName}
                              </Text>
                            </MyTooltip>
                          )}
                        </Td>
                        <Td
                          maxW={'154px'}
                          bg="white"
                          data-testid="dataset-detail-import-components-data-base-config-td-2"
                        >
                          {column.columnType}
                        </Td>
                        <Td
                          bg="white"
                          css={{
                            '& > span': {
                              display: 'block'
                            }
                          }}
                          data-testid="dataset-detail-import-components-data-base-config-td-3"
                        >
                          <MyTooltip
                            label={errors.columns?.[originalIndex]?.description?.message || ''}
                            data-testid="dataset-detail-import-components-data-base-config-tooltip-6"
                          >
                            <MyInput
                              {...register(`columns.${originalIndex}.description`, {
                                required: currentTable?.enabled && column.enabled ? true : false,
                                validate: (value) => {
                                  if (!currentTable?.enabled || !column.enabled) return true;
                                  return value?.trim() ? true : false;
                                }
                              })}
                              size="sm"
                              w={'100%'}
                              isDisabled={isOnlyRead || !column.enabled}
                              data-testid="dataset-detail-import-components-data-base-config-myinp-2"
                            />
                          </MyTooltip>
                        </Td>
                        <Td
                          bg="white"
                          data-testid="dataset-detail-import-components-data-base-config-td-4"
                        >
                          <Switch
                            disabled={isOnlyRead}
                            isChecked={column.enabled}
                            onChange={() => handleColumnToggle(originalIndex)}
                            colorScheme="blue"
                            size="md"
                            data-testid="dataset-detail-import-components-data-base-config-switch-1"
                          />
                        </Td>
                      </Tr>
                    );
                  })}
                </Tbody>
              </Table>
            </TableContainer>
          </Box>
        </Flex>
      </Flex>
      <Flex
        justify="flex-end"
        mt={8}
        data-testid="dataset-detail-import-components-data-base-config-flex-14"
      >
        <Button
          colorScheme="blue"
          onClick={handleSubmit(onSubmit)}
          px={8}
          size="md"
          isLoading={isSubmitting}
          data-testid="dataset-detail-import-components-data-base-config-submit-btn"
        >
          {t('dataset:confirm')}
        </Button>
      </Flex>
    </Flex>
  );
};

export default DataBaseConfig;
