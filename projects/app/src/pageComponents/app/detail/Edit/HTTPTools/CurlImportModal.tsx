import MyModal from '@fastgpt/web/components/common/MyModal';
import React from 'react';
import { useTranslation } from 'next-i18next';
import { Button, ModalBody, ModalFooter, Textarea } from '@chakra-ui/react';
import { useForm } from 'react-hook-form';
import { parseCurl } from '@fastgpt/global/common/string/http';
import { useToast } from '@fastgpt/web/hooks/useToast';
import { type HttpMethod, ContentTypes } from '@fastgpt/global/core/workflow/constants';
import type { ParamItemType } from './ManualToolModal';
import type { StoreSecretValueType } from '@fastgpt/global/common/secret/type';

export type CurlImportResult = {
  method: HttpMethod;
  path: string;
  params?: ParamItemType[];
  headers?: ParamItemType[];
  bodyType: string;
  bodyContent?: string;
  bodyFormData?: ParamItemType[];
  headerSecret?: StoreSecretValueType;
};

type CurlImportModalProps = {
  onClose: () => void;
  onImport: (result: CurlImportResult) => void;
};

const CurlImportModal = ({ onClose, onImport }: CurlImportModalProps) => {
  const { t } = useTranslation();
  const { toast } = useToast();

  const { register, handleSubmit } = useForm({
    defaultValues: {
      curlContent: ''
    }
  });

  const handleCurlImport = (data: { curlContent: string }) => {
    try {
      const parsed = parseCurl(data.curlContent);

      const convertToParamItemType = (
        items: Array<{ key: string; value?: string; type?: string }>
      ): ParamItemType[] => {
        return items.map((item) => ({
          key: item.key,
          value: item.value || ''
        }));
      };

      const { headerSecret, filteredHeaders } = (() => {
        let headerSecret: StoreSecretValueType | undefined;
        const filteredHeaders = parsed.headers.filter((header) => {
          if (header.key.toLowerCase() === 'authorization') {
            const authValue = header.value || '';
            if (authValue.startsWith('Bearer ')) {
              const token = authValue.substring(7).trim();
              headerSecret = {
                Bearer: {
                  value: token,
                  secret: ''
                }
              };
              return false;
            }
            if (authValue.startsWith('Basic ')) {
              const credentials = authValue.substring(6).trim();
              headerSecret = {
                Basic: {
                  value: credentials,
                  secret: ''
                }
              };
              return false;
            }
          }
          return true;
        });
        return { headerSecret, filteredHeaders };
      })();

      const bodyType = (() => {
        if (!parsed.body || parsed.body === '{}') {
          return ContentTypes.none;
        }
        return ContentTypes.json;
      })();

      const result: CurlImportResult = {
        method: parsed.method as HttpMethod,
        path: parsed.url,
        params: parsed.params.length > 0 ? convertToParamItemType(parsed.params) : undefined,
        headers: filteredHeaders.length > 0 ? convertToParamItemType(filteredHeaders) : undefined,
        bodyType,
        bodyContent: bodyType === ContentTypes.json ? parsed.body : undefined,
        ...(headerSecret && { headerSecret })
      };

      onImport(result);
      toast({
        title: t('common:import_success'),
        status: 'success'
      });
    } catch (error: any) {
      toast({
        title: t('common:import_failed'),
        description: error.message,
        status: 'error'
      });
      console.error('Curl import error:', error);
    }
  };

  return (
    <MyModal
      isOpen
      onClose={onClose}
      iconSrc="modal/edit"
      title={t('common:core.module.http.curl import')}
      w={600}
      data-testid="app-detail-edit-httptools-curl-import-modal-modal-1"
    >
      <ModalBody data-testid="app-detail-edit-httptools-curl-import-modal-modal-body-1">
        <Textarea
          rows={20}
          mt={2}
          autoFocus
          {...register('curlContent')}
          placeholder={t('common:core.module.http.curl import placeholder')}
          data-testid="app-detail-edit-httptools-curl-import-modal-textarea-el-1"
        />
      </ModalBody>
      <ModalFooter data-testid="app-detail-edit-httptools-curl-import-modal-modal-footer-1">
        <Button
          variant={'whiteBase'}
          mr={3}
          onClick={onClose}
          data-testid="app-detail-edit-httptools-curl-import-modal-close-btn"
        >
          {t('common:Close')}
        </Button>
        <Button
          onClick={handleSubmit(handleCurlImport)}
          data-testid="app-detail-edit-httptools-curl-import-modal-submit-btn"
        >
          {t('common:Confirm')}
        </Button>
      </ModalFooter>
    </MyModal>
  );
};

export default React.memo(CurlImportModal);
