import React, { useState } from 'react';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { useTranslation } from 'next-i18next';
import { Box, Button, HStack, ModalBody, ModalFooter, VStack, Flex, Link } from '@chakra-ui/react';
import FileSelector, { type SelectFileItemType } from '@/components/Select/FileSelectorBox';
import MyIcon from '@fastgpt/web/components/common/Icon';
import MyIconButton from '@fastgpt/web/components/common/Icon/button';
import { postTemplateDatasetCollection } from '@/web/core/dataset/api/collection';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { DatasetPageContext } from '@/web/core/dataset/context/datasetPageContext';
import { useContextSelector } from 'use-context-selector';
import { getDocPath } from '@/web/common/system/doc';
import { Trans } from 'next-i18next';

const TemplateImportModal = ({
  onFinish,
  onClose
}: {
  onFinish: () => void;
  onClose: () => void;
}) => {
  const { t } = useTranslation();
  const datasetId = useContextSelector(DatasetPageContext, (v) => v.datasetId);

  const [selectFiles, setSelectFiles] = useState<SelectFileItemType[]>([]);
  const [percent, setPercent] = useState(0);

  const { runAsync: onImport, loading: isImporting } = useRequest(
    async () => {
      await postTemplateDatasetCollection({
        datasetId,
        file: selectFiles[0].file,
        percentListen: setPercent
      });
    },
    {
      onSuccess() {
        onFinish();
        onClose();
      },
      successToast: t('common:import_success')
    }
  );

  const handleDownloadTemplate = () => {
    const templateContent = `q,a,indexes
"Who are you?","I am an AI assistant, here to help with your questions and provide support. I can assist with learning, daily life queries, and creative ideas.","1. What are you?\n2. What can you do?\n3. What topics can you help with?\n4. How do you assist users?\n5. What's your goal?","Who are you? I am an AI assistant..."
"What are you?","I am an AI assistant designed to help users with their questions and provide support across various topics.","What are you?","I am an AI assistant..."`;

    const blob = new Blob([templateContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');

    const url = URL.createObjectURL(blob);
    link.setAttribute('href', url);
    link.setAttribute('download', 'template.csv');
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <MyModal
      iconSrc="common/layer"
      iconColor={'primary.600'}
      title={t('dataset:template_dataset')}
      isOpen
      w={'500px'}
      h={'auto'}
      data-testid="dataset-detail-collection-card-template-import-modal-modal-1"
    >
      <ModalBody
        py={6}
        px={8}
        data-testid="dataset-detail-collection-card-template-import-modal-modal-b"
      >
        <VStack
          spacing={3}
          alignItems="stretch"
          data-testid="dataset-detail-collection-card-template-import-modal-vstack-"
        >
          <Flex
            justify={'space-between'}
            align={'center'}
            fontSize={'sm'}
            fontWeight={500}
            data-testid="dataset-detail-collection-card-template-import-modal-flex-1"
          >
            <Box
              color={'myGray.900'}
              data-testid="dataset-detail-collection-card-template-import-modal-box-1"
            >
              {t('dataset:upload_by_template_format')}
            </Box>
            <Link
              display={'flex'}
              alignItems={'center'}
              gap={0.5}
              href={getDocPath('/docs/introduction/guide/knowledge_base/template/')}
              color="primary.600"
              target="_blank"
              data-testid="dataset-detail-collection-card-template-import-modal-link-1"
            >
              <MyIcon
                name={'book'}
                w={'18px'}
                data-testid="dataset-detail-collection-card-template-import-modal-icon-1"
              />
              {t('common:Instructions')}
            </Link>
          </Flex>

          <Button
            variant="whiteBase"
            w={'100%'}
            h={'48px'}
            leftIcon={
              <MyIcon
                name={'common/download'}
                w={'18px'}
                data-testid="dataset-detail-collection-card-template-import-modal-icon-2"
              />
            }
            onClick={handleDownloadTemplate}
            data-testid="dataset-detail-collection-card-template-import-modal-downloa"
          >
            {t('dataset:download_csv_template')}
          </Button>

          <FileSelector
            maxCount={1}
            fileType=".csv"
            selectFiles={selectFiles}
            setSelectFiles={setSelectFiles}
            FileTypeNode={
              <Box
                fontSize={'xs'}
                data-testid="dataset-detail-collection-card-template-import-modal-box-2"
              >
                <Trans
                  i18nKey="file:template_csv_file_select_tip"
                  values={{
                    fileType: '.csv'
                  }}
                  components={{
                    highlight: (
                      <Box
                        as="span"
                        color="primary.600"
                        fontWeight="medium"
                        data-testid="dataset-detail-collection-card-template-import-modal-box-3"
                      />
                    )
                  }}
                />
              </Box>
            }
          />

          {/* File render */}
          {selectFiles.length > 0 && (
            <VStack gap={2} data-testid="dataset-detail-collection-card-template-import-modal-vs-2">
              {selectFiles.map((item, index) => (
                <HStack
                  key={index}
                  w={'100%'}
                  data-testid="dataset-detail-collection-card-template-import-modal-hstack-"
                >
                  <MyIcon
                    name={item.icon as any}
                    w={'1rem'}
                    data-testid="dataset-detail-collection-card-template-import-modal-icon-3"
                  />
                  <Box
                    color={'myGray.900'}
                    data-testid="dataset-detail-collection-card-template-import-modal-box-4"
                  >
                    {item.name}
                  </Box>
                  <Box
                    fontSize={'xs'}
                    color={'myGray.500'}
                    flex={1}
                    data-testid="dataset-detail-collection-card-template-import-modal-box-5"
                  >
                    {item.size}
                  </Box>
                  <MyIconButton
                    icon="delete"
                    hoverColor="red.500"
                    hoverBg="red.50"
                    onClick={() => {
                      setSelectFiles(selectFiles.filter((_, i) => i !== index));
                    }}
                    data-testid="dataset-detail-collection-card-template-import-modal-delete-"
                  />
                </HStack>
              ))}
            </VStack>
          )}
        </VStack>
      </ModalBody>
      <ModalFooter data-testid="dataset-detail-collection-card-template-import-modal-modal-f">
        <Button
          isLoading={isImporting}
          variant="whiteBase"
          mr={2}
          onClick={onClose}
          data-testid="dataset-detail-collection-card-template-import-modal-close-b"
        >
          {t('common:Close')}
        </Button>
        <Button
          onClick={onImport}
          isDisabled={selectFiles.length === 0 || isImporting}
          data-testid="dataset-detail-collection-card-template-import-modal-import-"
        >
          {isImporting
            ? percent === 100
              ? t('dataset:data_parsing')
              : t('dataset:data_uploading', { num: percent })
            : t('common:comfirm_import')}
        </Button>
      </ModalFooter>
    </MyModal>
  );
};

export default TemplateImportModal;
