/**
 * @file 连接数据库配置表单
 */
import React, { useState, useEffect } from 'react';
import { Box, Flex, Input, VStack, HStack, Text, Alert } from '@chakra-ui/react';
import { useForm, Controller } from 'react-hook-form';
import { useTranslation } from 'next-i18next';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { DatasetImportContext } from '../Context';
import { useContextSelector } from 'use-context-selector';
import FormBottomButtons from './FormBottomButtons';
import { databaseAddrValidator } from '../utils';
import type { DatabaseConfig } from '@fastgpt/global/core/dataset/type';
import { DatabaseTypeEnum } from '@fastgpt/global/core/dataset/constants';
import { DatasetPageContext } from '@/web/core/dataset/context/datasetPageContext';
import MyInput from '@/components/MyInput';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import DatabaseTypeSelector from './DatabaseTypeSelector';
import { getDatabaseTypeConfig, getDefaultPort } from './databaseTypeConfig';

export type DatabaseFormData = {
  clientType: DatabaseConfig['clientType'];
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  poolSize: number;
  // PostgreSQL / MSSQL / Oracle specific
  schema?: string;
};

const PORT_RANGE = [1, 65535];

const ConnectDatabaseConfig = () => {
  const { t } = useTranslation();
  const [showPassword, setShowPassword] = useState(false);

  const goToNext = useContextSelector(DatasetImportContext, (v) => v.goToNext);
  const setCurrentTab = useContextSelector(DatasetImportContext, (v) => v.setTab);
  const isEditMode = useContextSelector(DatasetImportContext, (v) => v.isEditMode);
  const datasetId = useContextSelector(DatasetImportContext, (v) => v.datasetId);
  const loadDatasetDetail = useContextSelector(DatasetPageContext, (v) => v.loadDatasetDetail);
  const databaseConfig = useContextSelector(
    DatasetPageContext,
    (v) => v.datasetDetail?.databaseConfig
  );

  const defaultValues = {
    clientType: (databaseConfig?.clientType || DatabaseTypeEnum.mysql) as DatabaseTypeEnum,
    host: databaseConfig?.host || '',
    port:
      databaseConfig?.port ||
      getDefaultPort((databaseConfig?.clientType || DatabaseTypeEnum.mysql) as DatabaseTypeEnum),
    database: databaseConfig?.database || '',
    user: databaseConfig?.user || '',
    password: databaseConfig?.password || '',
    poolSize: databaseConfig?.poolSize || 20,
    // PostgreSQL / MSSQL / Oracle specific
    schema: (databaseConfig as any)?.schema || ''
  };

  const {
    register,
    handleSubmit,
    watch,
    getValues,
    reset,
    control,
    setValue,
    formState: { errors, isValid }
  } = useForm<DatabaseFormData>({
    defaultValues,
    mode: 'onChange'
  });

  // 页面加载时重新执行一次loadDatasetDetail
  useEffect(() => {
    if (loadDatasetDetail) {
      loadDatasetDetail(datasetId).then((res) => {
        const databaseConfig = res.databaseConfig;
        const defaultValues = {
          clientType: (databaseConfig?.clientType || DatabaseTypeEnum.mysql) as DatabaseTypeEnum,
          host: databaseConfig?.host || '',
          port:
            databaseConfig?.port ||
            getDefaultPort(
              (databaseConfig?.clientType || DatabaseTypeEnum.mysql) as DatabaseTypeEnum
            ),
          database: databaseConfig?.database || '',
          user: databaseConfig?.user || '',
          password: databaseConfig?.password || '',
          poolSize: databaseConfig?.poolSize || 20,
          schema: (databaseConfig as any)?.schema || ''
        };
        reset(defaultValues);
      });
    }
  }, []);

  const formData = watch();
  const currentClientType = watch('clientType') as DatabaseTypeEnum;
  const currentTypeConfig = getDatabaseTypeConfig(currentClientType);

  // Handle database type change - update port and default database
  const handleDatabaseTypeChange = (type: DatabaseTypeEnum) => {
    setValue('clientType', type);
    setValue('port', getDefaultPort(type));
    // Oracle 默认数据库名为 XEPDB1
    const typeConfig = getDatabaseTypeConfig(type);
    if (typeConfig?.defaultDatabase && !getValues('database')) {
      setValue('database', typeConfig.defaultDatabase);
    }
  };

  const handleSuccess = async (isGoNext = true) => {
    if (isGoNext) {
      !isEditMode ? goToNext() : setCurrentTab(1);
    }
  };

  return (
    <Box
      w="full"
      maxW="800px"
      mx="auto"
      p={2}
      data-testid="dataset-detail-import-components-connect-database-form-box-1"
    >
      {/* Edit Mode Warning Banner */}
      {isEditMode && (
        <Alert
          status="warning"
          borderRadius="md"
          mb={4}
          py={3}
          px={4}
          bgColor={'yellow.50'}
          data-testid="dataset-detail-import-components-connect-database-form-alert"
        >
          <HStack data-testid="dataset-detail-import-components-connect-database-form-hstac">
            <MyIcon
              name="common/info"
              w={4}
              h={4}
              color="yellow.500"
              data-testid="dataset-detail-import-components-connect-database-form-commo"
            ></MyIcon>
            <Text
              color="myGray.600"
              fontSize="sm"
              data-testid="dataset-detail-import-components-connect-database-form-text-"
            >
              {t('dataset:edit_database_warning')}
            </Text>
          </HStack>
        </Alert>
      )}

      {/* Form */}
      <VStack
        spacing={6}
        align="stretch"
        data-testid="dataset-detail-import-components-connect-database-form-vstac"
      >
        {/* Database Type */}
        <Box data-testid="dataset-detail-import-components-connect-database-form-box-2">
          <FormLabel
            required
            fontSize="14px"
            fontWeight="medium"
            color="myGray.900"
            mb={4}
            data-testid="dataset-detail-import-components-connect-database-form-form-"
          >
            {t('dataset:database_type')}
          </FormLabel>
          {isEditMode ? (
            <Box data-testid="dataset-detail-import-components-connect-database-form-box-3">
              <Flex
                alignItems="center"
                data-testid="dataset-detail-import-components-connect-database-form-flex-"
              >
                <MyIcon
                  name={currentTypeConfig?.icon as any}
                  w="16px"
                  h="16px"
                  mr={1}
                  flexShrink={0}
                  data-testid="dataset-detail-import-components-connect-database-form-icon-"
                />
                <Text
                  fontSize="sm"
                  color="#24282C"
                  lineHeight="20px"
                  data-testid="dataset-detail-import-components-connect-database-form--2"
                >
                  {currentTypeConfig?.name}
                </Text>
              </Flex>
            </Box>
          ) : (
            <Controller
              name="clientType"
              control={control}
              render={({ field }) => (
                <DatabaseTypeSelector
                  value={field.value as DatabaseTypeEnum}
                  onChange={handleDatabaseTypeChange}
                  isDisabled={isEditMode}
                  data-testid="dataset-detail-import-connect-database-form-tab-1"
                />
              )}
            />
          )}
        </Box>

        {/* Database Host */}
        <Box data-testid="dataset-detail-import-components-connect-database-form-box-4">
          <FormLabel
            required
            mb={1}
            data-testid="dataset-detail-import-components-connect-database-form--9"
          >
            {t('dataset:database_host')}
          </FormLabel>
          <Box
            css={{
              '& > span': {
                display: 'block'
              }
            }}
            data-testid="dataset-detail-import-components-connect-database-form-box-5"
          >
            <MyTooltip
              label={t('dataset:database_host_tooltip')}
              data-testid="dataset-detail-import-components-connect-database-form-toolt"
            >
              <Input
                placeholder={t('dataset:host_placeholder')}
                isInvalid={Boolean(errors.host)}
                {...register('host', {
                  required: true,
                  validate: (v) => {
                    const res = databaseAddrValidator(v);
                    return res === true ? true : false;
                  }
                })}
                data-testid="dataset-detail-import-components-connect-database-form-input"
              />
            </MyTooltip>
          </Box>
        </Box>

        {/* Port */}
        <Box data-testid="dataset-detail-import-components-connect-database-form-box-6">
          <FormLabel
            required
            mb={1}
            data-testid="dataset-detail-import-components-connect-database-form--3"
          >
            {t('dataset:port')}
          </FormLabel>
          <Box
            css={{
              '& > span': {
                display: 'block'
              }
            }}
            data-testid="dataset-detail-import-components-connect-database-form-box-7"
          >
            <MyTooltip
              label={t('dataset:database_host_port_tip', {
                min: PORT_RANGE[0],
                max: PORT_RANGE[1]
              })}
              data-testid="dataset-detail-import-components-connect-database-form--10"
            >
              <Input
                type="number"
                placeholder={String(getDefaultPort(currentClientType))}
                isInvalid={Boolean(errors.port)}
                {...register('port', {
                  required: true,
                  min: PORT_RANGE[0],
                  max: PORT_RANGE[1],
                  valueAsNumber: true
                })}
                data-testid="dataset-detail-import-components-connect-database-form--4"
              />
            </MyTooltip>
            {errors.port?.message}
          </Box>
        </Box>

        {/* Database Name / Oracle ServiceName */}
        <Box data-testid="dataset-detail-import-components-connect-database-form-box-8">
          <FormLabel
            required
            mb={1}
            data-testid="dataset-detail-import-components-connect-database-form--11"
          >
            {t('dataset:database_name')}
            {currentTypeConfig?.databaseTooltipKey && (
              <QuestionTip
                label={t(currentTypeConfig.databaseTooltipKey)}
                data-testid="dataset-detail-import-components-connect-database-form-quest"
              />
            )}
          </FormLabel>
          <Input
            placeholder={
              currentTypeConfig?.databasePlaceholderKey
                ? t(currentTypeConfig.databasePlaceholderKey) || ''
                : ''
            }
            isInvalid={!!errors.database}
            {...register('database', {
              required: true
            })}
            data-testid="dataset-detail-import-components-connect-database-form--15"
          />
        </Box>

        {/* Username */}
        <Box data-testid="dataset-detail-import-components-connect-database-form-box-9">
          <FormLabel
            required
            mb={1}
            data-testid="dataset-detail-import-components-connect-database-form--5"
          >
            {t('dataset:database_username')}
          </FormLabel>
          <Input
            isInvalid={!!errors.user}
            {...register('user', {
              required: true
            })}
            data-testid="dataset-detail-import-components-connect-database-form--19"
          />
        </Box>

        {/* Password */}
        <Box data-testid="dataset-detail-import-components-connect-database-form--12">
          <FormLabel
            required
            mb={1}
            data-testid="dataset-detail-import-components-connect-database-form--6"
          >
            {t('dataset:database_password')}
          </FormLabel>
          <MyInput
            rightIcon={
              isEditMode ? undefined : (
                <>
                  <MyIcon
                    cursor={'pointer'}
                    onClick={() => setShowPassword((e) => !e)}
                    name={showPassword ? 'visible' : 'invisible'}
                    w={4}
                    h={4}
                    data-testid="dataset-detail-import-components-connect-database-form--13"
                  ></MyIcon>
                </>
              )
            }
            type={isEditMode ? 'password' : showPassword ? 'text' : 'password'}
            maxLength={255}
            isInvalid={!!errors.password}
            {...register('password', {
              required: true
            })}
          />
        </Box>

        {/* Schema - for PostgreSQL, MSSQL, Oracle */}
        {currentTypeConfig?.hasSchema && (
          <Box data-testid="dataset-detail-import-components-connect-database-form--16">
            <FormLabel
              mb={1}
              data-testid="dataset-detail-import-components-connect-database-form--7"
            >
              {t('dataset:database_schema')}
              <QuestionTip
                label={t(currentTypeConfig?.schemaTooltipKey || 'dataset:database_schema_tooltip')}
                data-testid="dataset-detail-import-components-connect-database-form--14"
              />
            </FormLabel>
            <Input
              placeholder={
                t(
                  currentTypeConfig?.schemaPlaceholderKey || 'dataset:database_schema_placeholder'
                ) || ''
              }
              {...register('schema')}
              data-testid="dataset-detail-import-components-connect-database-form--21"
            />
          </Box>
        )}

        {/* Connection Pool Size */}
        <Box data-testid="dataset-detail-import-components-connect-database-form--20">
          <FormLabel
            required
            mb={1}
            data-testid="dataset-detail-import-components-connect-database-form--8"
          >
            {t('dataset:connection_pool_size')}
            <QuestionTip
              label={t('dataset:connection_pool_size_tooltip')}
              data-testid="dataset-detail-import-components-connect-database-form--17"
            />
          </FormLabel>
          <Box
            css={{
              '& > span': {
                display: 'block'
              }
            }}
            data-testid="dataset-detail-import-components-connect-database-form--22"
          >
            <MyTooltip
              label={t('dataset:connection_pool_range_tip')}
              data-testid="dataset-detail-import-components-connect-database-form--18"
            >
              <Input
                type="number"
                placeholder="20"
                isInvalid={!!errors.poolSize}
                {...register('poolSize', {
                  required: true,
                  min: 1,
                  max: 100,
                  valueAsNumber: true,
                  validate: (value) => Number.isInteger(value)
                })}
                data-testid="dataset-detail-import-components-connect-database-form--23"
              />
            </MyTooltip>
          </Box>
        </Box>
        <FormBottomButtons
          isEditMode={isEditMode}
          formData={formData}
          datasetId={datasetId}
          beforeSubmit={handleSubmit}
          onSuccess={handleSuccess}
          originalConfig={defaultValues}
          data-testid="dataset-detail-import-components-connect-database-form-formb"
        />
      </VStack>
    </Box>
  );
};

export default ConnectDatabaseConfig;
