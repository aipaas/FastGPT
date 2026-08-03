import React from 'react';
import { ModalFooter, ModalBody, Button, Flex, Box } from '@chakra-ui/react';
import MyModal from '@fastgpt/web/components/common/MyModal/index';
import { useTranslation } from 'next-i18next';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { useForm } from 'react-hook-form';
import { useToast } from '@fastgpt/web/hooks/useToast';
import ApiDatasetForm from '@/pageComponents/dataset/ApiDatasetForm';
import { useContextSelector } from 'use-context-selector';
import { DatasetPageContext } from '@/web/core/dataset/context/datasetPageContext';
import { getDocPath } from '@/web/common/system/doc';
import MyIcon from '@fastgpt/web/components/common/Icon';
import type { ApiDatasetServerType } from '@fastgpt/global/core/dataset/apiDataset/type';
import { DatasetTypeMap } from '@fastgpt/global/core/dataset/constants';

export type EditAPIDatasetInfoFormType = {
  id: string;
  apiDatasetServer?: ApiDatasetServerType;
};

const EditAPIDatasetInfoModal = ({
  onClose,
  onEdit,
  title,
  ...defaultForm
}: EditAPIDatasetInfoFormType & {
  title: string;
  onClose: () => void;
  onEdit: (data: EditAPIDatasetInfoFormType) => any;
}) => {
  const { t } = useTranslation();
  const { toast } = useToast();

  const datasetDetail = useContextSelector(DatasetPageContext, (v) => v.datasetDetail);
  const type = datasetDetail.type;

  const form = useForm<EditAPIDatasetInfoFormType>({
    defaultValues: defaultForm
  });

  const { runAsync: onSave, loading } = useRequest(
    (data: EditAPIDatasetInfoFormType) => onEdit(data),
    {
      onSuccess: (res) => {
        toast({
          title: t('common:update_success'),
          status: 'success'
        });
        onClose();
      }
    }
  );

  return (
    <MyModal
      isOpen
      onClose={onClose}
      w={'450px'}
      iconSrc="modal/edit"
      title={title}
      data-testid="dataset-detail-info-components-edit-api-service-modal-modal-"
    >
      <ModalBody data-testid="dataset-detail-info-components-edit-api-service-modal-m-2">
        {DatasetTypeMap[type]?.courseUrl && (
          <Flex
            alignItems={'center'}
            justifyContent={'space-between'}
            data-testid="dataset-detail-info-components-edit-api-service-modal-flex-1"
          >
            <Box
              color={'myGray.900'}
              fontSize={'sm'}
              fontWeight={500}
              data-testid="dataset-detail-info-components-edit-api-service-modal-box-1"
            >
              {t('dataset:apidataset_configuration')}
            </Box>
            <Flex
              alignItems={'center'}
              justifyContent={'flex-end'}
              color={'primary.600'}
              fontSize={'sm'}
              cursor={'pointer'}
              onClick={() => window.open(getDocPath(DatasetTypeMap[type].courseUrl!), '_blank')}
              data-testid="dataset-detail-info-components-edit-api-service-modal-flex-2"
            >
              <MyIcon
                name={'book'}
                w={4}
                mr={0.5}
                data-testid="dataset-detail-info-components-edit-api-service-modal-icon-1"
              />
              {t('common:Instructions')}
            </Flex>
          </Flex>
        )}
        <ApiDatasetForm
          datasetId={datasetDetail._id}
          type={type}
          form={form as any}
          data-testid="dataset-detail-info-components-edit-api-service-modal-apidat"
        />
      </ModalBody>
      <ModalFooter data-testid="dataset-detail-info-components-edit-api-service-modal-m-3">
        <Button
          isLoading={loading}
          onClick={form.handleSubmit(onSave)}
          px={6}
          data-testid="dataset-detail-info-components-edit-api-service-modal-form-b"
        >
          {t('common:Confirm')}
        </Button>
      </ModalFooter>
    </MyModal>
  );
};

export default EditAPIDatasetInfoModal;
