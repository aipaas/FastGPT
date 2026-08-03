import React, { useEffect } from 'react';
import dynamic from 'next/dynamic';
import { useTranslation } from 'next-i18next';
import { useFieldArray, useForm } from 'react-hook-form';
import {
  Box,
  Button,
  Flex,
  Table,
  Thead,
  Tbody,
  Tr,
  Th,
  Td,
  TableContainer,
  Input
} from '@chakra-ui/react';
import { getNanoid } from '@fastgpt/global/common/string/tools';
import MyIcon from '@fastgpt/web/components/common/Icon';
import Loading from '@fastgpt/web/components/common/MyLoading';
import { useContextSelector } from 'use-context-selector';
import { DatasetImportContext } from '../Context';
import { getFileIcon } from '@fastgpt/global/common/file/icon';
import { SmallAddIcon } from '@chakra-ui/icons';

const DataProcess = dynamic(() => import('../commonProgress/DataProcess'), {
  loading: () => (
    <Loading
      fixed={false}
      data-testid="dataset-detail-import-diff-source-external-file-loading-1"
    />
  )
});
const Upload = dynamic(() => import('../commonProgress/Upload'));
const PreviewData = dynamic(() => import('../commonProgress/PreviewData'));

const ExternalFileCollection = () => {
  const activeStep = useContextSelector(DatasetImportContext, (v) => v.activeStep);

  return (
    <>
      {activeStep === 0 && (
        <CustomLinkInput data-testid="dataset-detail-import-diff-source-external-file-customlinkin" />
      )}
      {activeStep === 1 && (
        <DataProcess data-testid="dataset-detail-import-diff-source-external-file-dataprocess-" />
      )}
      {activeStep === 2 && (
        <PreviewData data-testid="dataset-detail-import-diff-source-external-file-previewdata-" />
      )}
      {activeStep === 3 && (
        <Upload data-testid="dataset-detail-import-diff-source-external-file-upload-el-1" />
      )}
    </>
  );
};

export default React.memo(ExternalFileCollection);

const CustomLinkInput = () => {
  const { t } = useTranslation();
  const { goToNext, sources, setSources } = useContextSelector(DatasetImportContext, (v) => v);
  const { register, reset, handleSubmit, control } = useForm<{
    list: {
      sourceName: string;
      externalFileUrl: string;
      externalFileId: string;
    }[];
  }>({
    defaultValues: {
      list: [
        {
          sourceName: '',
          externalFileUrl: '',
          externalFileId: ''
        }
      ]
    }
  });

  const {
    fields: list,
    append,
    remove,
    update
  } = useFieldArray({
    control,
    name: 'list'
  });

  useEffect(() => {
    if (sources.length > 0) {
      reset({
        list: sources.map((item) => ({
          sourceName: item.sourceName,
          externalFileUrl: item.externalFileUrl || '',
          externalFileId: item.externalFileId || ''
        }))
      });
    }
  }, []);

  return (
    <Box data-testid="dataset-detail-import-diff-source-external-file-box-1">
      <TableContainer data-testid="dataset-detail-import-diff-source-external-file-table-contai">
        <Table bg={'white'} data-testid="dataset-detail-import-diff-source-external-file-table-1">
          <Thead data-testid="dataset-detail-import-diff-source-external-file-thead-1">
            <Tr bg={'myGray.50'} data-testid="dataset-detail-import-diff-source-external-file-tr-1">
              <Th data-testid="dataset-detail-import-diff-source-external-file-th-1">
                {t('dataset:external_url')}
              </Th>
              <Th data-testid="dataset-detail-import-diff-source-external-file-th-2">
                {t('dataset:external_id')}
              </Th>
              <Th data-testid="dataset-detail-import-diff-source-external-file-th-3">
                {t('dataset:filename')}
              </Th>
              <Th data-testid="dataset-detail-import-diff-source-external-file-th-4"></Th>
            </Tr>
          </Thead>
          <Tbody data-testid="dataset-detail-import-diff-source-external-file-tbody-1">
            {list.map((item, index) => (
              <Tr key={item.id} data-testid="dataset-detail-import-diff-source-external-file-tr-2">
                <Td data-testid="dataset-detail-import-diff-source-external-file-td-1">
                  <Input
                    {...register(`list.${index}.externalFileUrl`, {
                      required: index !== list.length - 1,
                      onBlur(e) {
                        const val = (e.target.value || '') as string;
                        if (val.includes('.') && !list[index]?.sourceName) {
                          const sourceName = val.split('/').pop() || '';
                          update(index, {
                            ...list[index],
                            externalFileUrl: val,
                            sourceName: decodeURIComponent(sourceName)
                          });
                        }
                        if (val && index === list.length - 1) {
                          append({
                            sourceName: '',
                            externalFileUrl: '',
                            externalFileId: ''
                          });
                        }
                      }
                    })}
                    data-testid="dataset-detail-import-diff-source-external-file-input-1"
                  />
                </Td>
                <Td data-testid="dataset-detail-import-diff-source-external-file-td-2">
                  <Input
                    {...register(`list.${index}.externalFileId`)}
                    data-testid="dataset-detail-import-diff-source-external-file-input-el-1"
                  />
                </Td>
                <Td data-testid="dataset-detail-import-diff-source-external-file-td-3">
                  <Input
                    {...register(`list.${index}.sourceName`)}
                    data-testid="dataset-detail-import-diff-source-external-file-input-el-2"
                  />
                </Td>
                <Td data-testid="dataset-detail-import-diff-source-external-file-td-4">
                  <MyIcon
                    name={'delete'}
                    w={'16px'}
                    cursor={'pointer'}
                    _hover={{ color: 'red.600' }}
                    onClick={() => remove(index)}
                    data-testid="dataset-detail-import-diff-source-external-file-icon-1"
                  />
                </Td>
              </Tr>
            ))}
          </Tbody>
        </Table>
      </TableContainer>
      <Flex
        mt={5}
        justifyContent={'space-between'}
        data-testid="dataset-detail-import-diff-source-external-file-flex-1"
      >
        <Button
          variant={'whitePrimary'}
          leftIcon={
            <SmallAddIcon data-testid="dataset-detail-import-diff-source-external-file-smalladdicon" />
          }
          onClick={() => {
            append({
              sourceName: '',
              externalFileUrl: '',
              externalFileId: ''
            });
          }}
          data-testid="dataset-detail-import-diff-source-external-file-btn-1"
        >
          {t('common:add_new')}
        </Button>
        <Button
          isDisabled={list.filter((item) => !!item.externalFileUrl).length === 0}
          onClick={handleSubmit((data) => {
            setSources(
              data.list
                .filter((item) => !!item.externalFileUrl)
                .map((item) => ({
                  id: getNanoid(32),
                  createStatus: 'waiting',
                  sourceName: item.sourceName || item.externalFileUrl,
                  icon: getFileIcon(item.externalFileUrl),
                  externalFileId: item.externalFileId,
                  externalFileUrl: item.externalFileUrl
                }))
            );

            goToNext();
          })}
          data-testid="dataset-detail-import-diff-source-external-file-submit-btn"
        >
          {t('common:next_step')}
        </Button>
      </Flex>
    </Box>
  );
};
