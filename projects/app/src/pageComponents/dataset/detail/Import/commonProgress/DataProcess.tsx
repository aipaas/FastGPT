import React, { useCallback } from 'react';
import {
  Box,
  Flex,
  Button,
  Checkbox,
  Accordion,
  AccordionItem,
  AccordionButton,
  AccordionPanel,
  AccordionIcon,
  HStack
} from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import MyTag from '@fastgpt/web/components/common/Tag/index';
import { useContextSelector } from 'use-context-selector';
import { DatasetImportContext } from '../Context';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import { shadowLight } from '@fastgpt/web/styles/theme';
import CollectionChunkForm from '../../Form/CollectionChunkForm';

function DataProcess() {
  const { t } = useTranslation();
  const { feConfigs } = useSystemStore();

  const { goToNext, processParamsForm } = useContextSelector(DatasetImportContext, (v) => v);
  const { register, watch } = processParamsForm;
  const customPdfParseValue = watch('customPdfParse');

  const Title = useCallback(({ title }: { title: string }) => {
    return (
      <AccordionButton
        bg={'none !important'}
        p={2}
        data-testid="dataset-detail-import-common-progress-data-process-accordion"
      >
        <Box
          w={'3px'}
          h={'16px'}
          bg={'primary.600'}
          borderRadius={'2px'}
          mr={2}
          data-testid="dataset-detail-import-common-progress-data-process-box-1"
        />
        <Box
          color={'myGray.900'}
          flex={'1 0 0'}
          textAlign={'left'}
          data-testid="dataset-detail-import-common-progress-data-process-box-2"
        >
          {title}
        </Box>
        <AccordionIcon data-testid="dataset-detail-import-common-progress-data-process-acco-2" />
      </AccordionButton>
    );
  }, []);

  const showFileParseSetting = feConfigs?.showCustomPdfParse;

  return (
    <>
      <Box
        flex={'1 0 0'}
        maxW={['90vw', '640px']}
        m={'auto'}
        overflow={'auto'}
        data-testid="dataset-detail-import-common-progress-data-process-box-3"
      >
        <Accordion
          allowMultiple
          reduceMotion
          defaultIndex={[0, 1, 2]}
          data-testid="dataset-detail-import-common-progress-data-process-acco-3"
        >
          {showFileParseSetting && (
            <AccordionItem
              border={'none'}
              borderBottom={'base'}
              pb={4}
              data-testid="dataset-detail-import-common-progress-data-process-acco-4"
            >
              <Title
                title={t('dataset:import_file_parse_setting')}
                data-testid="dataset-detail-import-common-progress-data-process-title-1"
              />

              <AccordionPanel
                p={2}
                data-testid="dataset-detail-import-common-progress-data-process-acco-5"
              >
                <Flex
                  flexDirection={'column'}
                  gap={3}
                  border={'1px solid'}
                  borderColor={'primary.600'}
                  borderRadius={'md'}
                  boxShadow={shadowLight}
                  p={4}
                  data-testid="dataset-detail-import-common-progress-data-process-flex-1"
                >
                  {feConfigs.showCustomPdfParse && (
                    <HStack
                      spacing={1}
                      data-testid="dataset-detail-import-common-progress-data-process-hstack-1"
                    >
                      <Checkbox
                        isChecked={customPdfParseValue}
                        {...register('customPdfParse')}
                        data-testid="dataset-detail-import-common-progress-data-process-checkbox-"
                      >
                        <FormLabel data-testid="dataset-detail-import-common-progress-data-process-form-labe">
                          {t('dataset:pdf_enhance_parse')}
                        </FormLabel>
                      </Checkbox>
                      <QuestionTip
                        label={t('dataset:pdf_enhance_parse_tips')}
                        data-testid="dataset-detail-import-common-progress-data-process-question-"
                      />
                      {feConfigs?.show_pay && (
                        <MyTag
                          type={'borderSolid'}
                          borderColor={'myGray.200'}
                          bg={'myGray.100'}
                          color={'primary.600'}
                          py={1.5}
                          borderRadius={'md'}
                          px={3}
                          whiteSpace={'wrap'}
                          ml={1}
                          data-testid="dataset-detail-import-common-progress-data-process-tag-1"
                        >
                          {t('dataset:pdf_enhance_parse_price', {
                            price: feConfigs.customPdfParsePrice || 0
                          })}
                        </MyTag>
                      )}
                    </HStack>
                  )}
                </Flex>
              </AccordionPanel>
            </AccordionItem>
          )}

          <AccordionItem
            mt={4}
            border={'none'}
            data-testid="dataset-detail-import-common-progress-data-process-acco-6"
          >
            <Title
              title={t('dataset:import_data_process_setting')}
              data-testid="dataset-detail-import-common-progress-data-process-title-2"
            />

            <AccordionPanel
              p={2}
              data-testid="dataset-detail-import-common-progress-data-process-acco-7"
            >
              <CollectionChunkForm
                form={processParamsForm as any}
                data-testid="dataset-detail-import-common-progress-data-process-collectio"
              />
            </AccordionPanel>
          </AccordionItem>

          <Flex
            mt={5}
            gap={3}
            justifyContent={'flex-end'}
            data-testid="dataset-detail-import-common-progress-data-process-flex-2"
          >
            <Button
              onClick={() => {
                goToNext();
              }}
              data-testid="dataset-detail-import-common-progress-data-process-btn-1"
            >
              {t('common:next_step')}
            </Button>
          </Flex>
        </Accordion>
      </Box>
    </>
  );
}

export default React.memo(DataProcess);
