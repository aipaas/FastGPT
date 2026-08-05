import React, { useEffect } from 'react';
import dynamic from 'next/dynamic';
import { useTranslation } from 'next-i18next';
import { useForm } from 'react-hook-form';
import { Box, Button, Flex, Input, Link, Textarea } from '@chakra-ui/react';
import { getNanoid } from '@fastgpt/global/common/string/tools';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { LinkCollectionIcon } from '@fastgpt/global/core/dataset/constants';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import { getDocPath } from '@/web/common/system/doc';
import Loading from '@fastgpt/web/components/common/MyLoading';
import { useContextSelector } from 'use-context-selector';
import { DatasetImportContext } from '../Context';

const DataProcess = dynamic(() => import('../commonProgress/DataProcess'), {
  loading: () => (
    <Loading fixed={false} data-testid="dataset-detail-import-diff-source-file-link-loading-1" />
  )
});
const Upload = dynamic(() => import('../commonProgress/Upload'));
const PreviewData = dynamic(() => import('../commonProgress/PreviewData'));

const LinkCollection = () => {
  const activeStep = useContextSelector(DatasetImportContext, (v) => v.activeStep);

  return (
    <>
      {activeStep === 0 && (
        <CustomLinkImport data-testid="dataset-detail-import-diff-source-file-link-customlinkimport" />
      )}
      {activeStep === 1 && (
        <DataProcess data-testid="dataset-detail-import-diff-source-file-link-dataprocess-el-1" />
      )}
      {activeStep === 2 && (
        <PreviewData data-testid="dataset-detail-import-diff-source-file-link-previewdata-prev" />
      )}
      {activeStep === 3 && (
        <Upload data-testid="dataset-detail-import-diff-source-file-link-upload-el-1" />
      )}
    </>
  );
};

export default React.memo(LinkCollection);

const CustomLinkImport = () => {
  const { t } = useTranslation();
  const { feConfigs } = useSystemStore();
  const { goToNext, sources, setSources, processParamsForm } = useContextSelector(
    DatasetImportContext,
    (v) => v
  );
  const { register, reset, handleSubmit, watch } = useForm({
    defaultValues: {
      link: ''
    }
  });

  const link = watch('link');
  const linkList = link.split('\n').filter((item) => item);

  useEffect(() => {
    reset({
      link: sources
        .map((item) => item.link)
        .filter((item) => item)
        .join('\n')
    });
  }, []);

  return (
    <Box maxW={['100%', '800px']} data-testid="dataset-detail-import-diff-source-file-link-box-1">
      <Box
        display={['block', 'flex']}
        alignItems={'flex-start'}
        mt={1}
        data-testid="dataset-detail-import-diff-source-file-link-box-2"
      >
        <Box
          flex={'0 0 100px'}
          fontSize={'sm'}
          data-testid="dataset-detail-import-diff-source-file-link-box-3"
        >
          {t('common:core.dataset.import.Link name')}
        </Box>
        <Textarea
          flex={'1 0 0'}
          w={'100%'}
          rows={10}
          placeholder={t('common:core.dataset.import.Link name placeholder')}
          bg={'myGray.50'}
          overflowX={'auto'}
          whiteSpace={'nowrap'}
          {...register('link', {
            required: true
          })}
          data-testid="dataset-detail-import-diff-source-file-link-textarea-el-1"
        />
      </Box>
      <Box
        display={['block', 'flex']}
        alignItems={'center'}
        mt={4}
        data-testid="dataset-detail-import-diff-source-file-link-box-4"
      >
        <Box
          flex={'0 0 100px'}
          fontSize={'sm'}
          data-testid="dataset-detail-import-diff-source-file-link-box-5"
        >
          {t('common:core.dataset.website.Selector')}
          <Box
            color={'myGray.500'}
            fontSize={'sm'}
            data-testid="dataset-detail-import-diff-source-file-link-box-6"
          >
            {feConfigs?.docUrl && (
              <Link
                href={getDocPath('/docs/introduction/guide/knowledge_base/websync/#选择器如何使用')}
                target="_blank"
                data-testid="dataset-detail-import-diff-source-file-link-link-1"
              >
                {t('common:core.dataset.website.Selector Course')}
              </Link>
            )}
          </Box>
        </Box>
        <Input
          flex={'1 0 0'}
          maxW={['100%', '350px']}
          {...processParamsForm.register('webSelector')}
          placeholder={'body .content #document'}
          bg={'myGray.50'}
          data-testid="dataset-detail-import-diff-source-file-link-input-el-1"
        />
      </Box>

      <Flex
        my={4}
        flexWrap={'wrap'}
        gap={4}
        alignItems={'center'}
        pl={[0, '100px']}
        data-testid="dataset-detail-import-diff-source-file-link-flex-1"
      >
        {linkList.map((item, i) => (
          <Flex
            key={`${item}-${i}`}
            alignItems={'center'}
            px={4}
            py={2}
            borderRadius={'md'}
            bg={'myGray.100'}
            data-testid="dataset-detail-import-diff-source-file-link-flex-2"
          >
            <MyIcon
              name={LinkCollectionIcon}
              w={'16px'}
              data-testid="dataset-detail-import-diff-source-file-link-icon-1"
            />
            <Box
              ml={1}
              mr={3}
              wordBreak={'break-all'}
              data-testid="dataset-detail-import-diff-source-file-link-box-7"
            >
              {item}
            </Box>
            <MyIcon
              name={'common/closeLight'}
              w={'14px'}
              color={'myGray.500'}
              cursor={'pointer'}
              onClick={() => {
                const newLinkList = linkList.filter((link, index) => index !== i);
                reset({
                  link: newLinkList.join('\n')
                });
              }}
              data-testid="dataset-detail-import-diff-source-file-link-icon-2"
            />
          </Flex>
        ))}
      </Flex>
      <Flex
        mt={5}
        justifyContent={'flex-end'}
        data-testid="dataset-detail-import-diff-source-file-link-flex-3"
      >
        <Button
          onClick={handleSubmit((data) => {
            const newLinkList = data.link.split('\n').filter((item) => item);

            setSources(
              newLinkList.map((link) => ({
                id: getNanoid(32),
                createStatus: 'waiting',
                link,
                sourceName: link,
                icon: LinkCollectionIcon
              }))
            );

            goToNext();
          })}
          data-testid="dataset-detail-import-diff-source-file-link-submit-btn"
        >
          {t('common:next_step')}
        </Button>
      </Flex>
    </Box>
  );
};
