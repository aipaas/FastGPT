import React, { useState } from 'react';
import {
  Flex,
  TableContainer,
  Table,
  Thead,
  Tr,
  Th,
  Td,
  Tbody,
  Progress,
  IconButton,
  Box
} from '@chakra-ui/react';
import { type ImportSourceItemType } from '@/web/core/dataset/type';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useTranslation } from 'next-i18next';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import MyTag from '@fastgpt/web/components/common/Tag/index';

export const RenderUploadFiles = ({
  files,
  setFiles
}: {
  files: ImportSourceItemType[];
  setFiles: React.Dispatch<React.SetStateAction<ImportSourceItemType[]>>;
}) => {
  const { t } = useTranslation();

  return files.length > 0 ? (
    <>
      <TableContainer
        mt={5}
        data-testid="dataset-detail-import-components-render-files-table-containe"
      >
        <Table
          variant={'simple'}
          fontSize={'sm'}
          draggable={false}
          data-testid="dataset-detail-import-components-render-files-table-1"
        >
          <Thead
            draggable={false}
            data-testid="dataset-detail-import-components-render-files-thead-1"
          >
            <Tr
              bg={'myGray.100'}
              mb={2}
              data-testid="dataset-detail-import-components-render-files-tr-1"
            >
              <Th
                borderLeftRadius={'md'}
                borderBottom={'none'}
                py={4}
                data-testid="dataset-detail-import-components-render-files-th-1"
              >
                {t('file:file_name')}
              </Th>
              <Th
                borderBottom={'none'}
                py={4}
                data-testid="dataset-detail-import-components-render-files-th-2"
              >
                {t('common:core.dataset.import.Upload file progress')}
              </Th>
              <Th
                borderBottom={'none'}
                py={4}
                data-testid="dataset-detail-import-components-render-files-th-3"
              >
                {t('file:file_size')}
              </Th>
              <Th
                borderRightRadius={'md'}
                borderBottom={'none'}
                py={4}
                data-testid="dataset-detail-import-components-render-files-th-4"
              >
                {t('common:Action')}
              </Th>
            </Tr>
          </Thead>
          <Tbody data-testid="dataset-detail-import-components-render-files-tbody-1">
            {files.map((item) => (
              <Tr key={item.id} data-testid="dataset-detail-import-components-render-files-tr-2">
                <Td data-testid="dataset-detail-import-components-render-files-td-1">
                  <Flex
                    alignItems={'center'}
                    data-testid="dataset-detail-import-components-render-files-flex-1"
                  >
                    <MyIcon
                      name={item.icon as any}
                      w={'16px'}
                      mr={1}
                      data-testid="dataset-detail-import-components-render-files-icon-1"
                    />
                    {item.sourceName}
                  </Flex>
                </Td>
                <Td data-testid="dataset-detail-import-components-render-files-td-2">
                  {item.errorMsg ? (
                    <MyTooltip
                      label={item.errorMsg}
                      data-testid="dataset-detail-import-components-render-files-tooltip-1"
                    >
                      <MyTag
                        colorSchema={'red'}
                        data-testid="dataset-detail-import-components-render-files-tag-1"
                      >
                        <Box
                          mr={1}
                          data-testid="dataset-detail-import-components-render-files-box-1"
                        >
                          {t('common:Error')}
                        </Box>
                        <MyIcon
                          name={'help'}
                          w={'0.9rem'}
                          color={'red.500'}
                          data-testid="dataset-detail-import-components-render-files-icon-2"
                        />
                      </MyTag>
                    </MyTooltip>
                  ) : (
                    <Flex
                      alignItems={'center'}
                      fontSize={'xs'}
                      data-testid="dataset-detail-import-components-render-files-flex-2"
                    >
                      <Progress
                        value={item.uploadedFileRate}
                        h={'6px'}
                        w={'100%'}
                        maxW={'210px'}
                        size="sm"
                        borderRadius={'20px'}
                        colorScheme={(item.uploadedFileRate || 0) >= 100 ? 'green' : 'blue'}
                        bg="myGray.200"
                        hasStripe
                        isAnimated
                        mr={2}
                        data-testid="dataset-detail-import-components-render-files-progress-el-1"
                      />
                      {`${item.uploadedFileRate}%`}
                    </Flex>
                  )}
                </Td>
                <Td data-testid="dataset-detail-import-components-render-files-td-3">
                  {item.sourceSize}
                </Td>
                <Td data-testid="dataset-detail-import-components-render-files-td-4">
                  {!item.isUploading && (
                    <Flex
                      alignItems={'center'}
                      gap={4}
                      data-testid="dataset-detail-import-components-render-files-flex-3"
                    >
                      <IconButton
                        variant={'grayDanger'}
                        size={'sm'}
                        icon={
                          <MyIcon
                            name={'delete'}
                            w={'14px'}
                            data-testid="dataset-detail-import-components-render-files-icon-3"
                          />
                        }
                        aria-label={''}
                        onClick={() => {
                          setFiles((state) => state.filter((file) => file.id !== item.id));
                        }}
                        data-testid="dataset-detail-import-components-render-files-icon-btn-1"
                      />
                    </Flex>
                  )}
                </Td>
              </Tr>
            ))}
          </Tbody>
        </Table>
      </TableContainer>
    </>
  ) : null;
};

export default RenderUploadFiles;
