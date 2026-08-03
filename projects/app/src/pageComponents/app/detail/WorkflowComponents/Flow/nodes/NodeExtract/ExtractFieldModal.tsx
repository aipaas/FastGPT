import React from 'react';
import {
  Box,
  Button,
  ModalFooter,
  ModalBody,
  Flex,
  Switch,
  Input,
  Textarea
} from '@chakra-ui/react';
import type { ContextExtractAgentItemType } from '@fastgpt/global/core/workflow/template/system/contextExtract/type';
import { useForm } from 'react-hook-form';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { useTranslation } from 'next-i18next';
import MySelect from '@fastgpt/web/components/common/MySelect';
import { toolValueTypeList } from '@fastgpt/global/core/workflow/constants';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import { WorkflowIOValueTypeEnum } from '@fastgpt/global/core/workflow/constants';

export const defaultField: ContextExtractAgentItemType = {
  valueType: WorkflowIOValueTypeEnum.string,
  required: false,
  defaultValue: '',
  desc: '',
  key: '',
  enum: ''
};

const ExtractFieldModal = ({
  defaultField,
  onClose,
  onSubmit
}: {
  defaultField: ContextExtractAgentItemType;
  onClose: () => void;
  onSubmit: (data: ContextExtractAgentItemType) => void;
}) => {
  const { t } = useTranslation();
  const { register, setValue, handleSubmit, watch } = useForm<ContextExtractAgentItemType>({
    defaultValues: defaultField
  });
  const required = watch('required');
  const valueType = watch('valueType');

  return (
    <MyModal
      isOpen={true}
      iconSrc="/imgs/workflow/extract.png"
      title={t('common:core.module.extract.Field Setting Title')}
      onClose={onClose}
      w={['90vw', '500px']}
      data-testid="app-detail-workflow-components-flow-nodes-node-extract-extra"
    >
      <ModalBody data-testid="app-detail-workflow-components-flow-nodes-node-extract--2">
        <Flex
          mt={2}
          alignItems={'center'}
          data-testid="app-detail-workflow-components-flow-nodes-node-extract--3"
        >
          <Flex
            alignItems={'center'}
            flex={['1 0 80px', '1 0 100px']}
            data-testid="app-detail-workflow-components-flow-nodes-node-extract--4"
          >
            <FormLabel data-testid="app-detail-workflow-components-flow-nodes-node-extract--5">
              {t('common:core.module.extract.Required')}
            </FormLabel>
            <QuestionTip
              ml={1}
              label={t('common:core.module.extract.Required Description')}
              data-testid="app-detail-workflow-components-flow-nodes-node-extract--6"
            ></QuestionTip>
          </Flex>
          <Switch
            {...register('required')}
            data-testid="app-detail-workflow-components-flow-nodes-node-extract--7"
          />
        </Flex>
        {required && (
          <Flex
            mt={5}
            alignItems={'center'}
            data-testid="app-detail-workflow-components-flow-nodes-node-extract--8"
          >
            <FormLabel
              flex={['0 0 80px', '0 0 100px']}
              data-testid="app-detail-workflow-components-flow-nodes-node-extract--9"
            >
              {t('common:core.module.Default value')}
            </FormLabel>
            <Input
              bg={'myGray.50'}
              placeholder={t('common:core.module.Default value placeholder')}
              {...register('defaultValue')}
              data-testid="app-detail-workflow-components-flow-nodes-node-extract--10"
            />
          </Flex>
        )}

        <Flex
          alignItems={'center'}
          mt={5}
          data-testid="app-detail-workflow-components-flow-nodes-node-extract--11"
        >
          <FormLabel
            flex={['0 0 80px', '0 0 100px']}
            data-testid="app-detail-workflow-components-flow-nodes-node-extract--12"
          >
            {t('common:core.module.Data Type')}
          </FormLabel>
          <Box
            flex={'1 0 0'}
            data-testid="app-detail-workflow-components-flow-nodes-node-extract--13"
          >
            <MySelect<string>
              list={toolValueTypeList}
              value={valueType}
              onChange={(e) => {
                setValue('valueType', e as any);
              }}
            />
          </Box>
        </Flex>

        <Flex
          mt={5}
          alignItems={'center'}
          data-testid="app-detail-workflow-components-flow-nodes-node-extract--14"
        >
          <FormLabel
            flex={['0 0 80px', '0 0 100px']}
            data-testid="app-detail-workflow-components-flow-nodes-node-extract--15"
          >
            {t('common:field_name')}
          </FormLabel>
          <Input
            bg={'myGray.50'}
            placeholder="name/age/sql"
            maxLength={100}
            {...register('key', { required: true })}
            data-testid="app-detail-workflow-components-flow-nodes-node-extract--16"
          />
        </Flex>
        <Flex
          mt={5}
          alignItems={'center'}
          data-testid="app-detail-workflow-components-flow-nodes-node-extract--17"
        >
          <FormLabel
            flex={['0 0 80px', '0 0 100px']}
            data-testid="app-detail-workflow-components-flow-nodes-node-extract--18"
          >
            {t('common:core.module.Field Description')}
          </FormLabel>
          <Input
            bg={'myGray.50'}
            placeholder={t('common:core.module.extract.Field Description Placeholder')}
            {...register('desc', { required: true })}
            data-testid="app-detail-workflow-components-flow-nodes-node-extract--19"
          />
        </Flex>
        {(valueType === 'string' || valueType === 'number') && (
          <Box mt={5} data-testid="app-detail-workflow-components-flow-nodes-node-extract--20">
            <Flex
              alignItems={'center'}
              data-testid="app-detail-workflow-components-flow-nodes-node-extract--21"
            >
              <FormLabel data-testid="app-detail-workflow-components-flow-nodes-node-extract--22">
                {t('common:core.module.extract.Enum Value')} ({t('common:choosable')})
              </FormLabel>
              <QuestionTip
                ml={1}
                label={t('common:core.module.extract.Enum Description')}
                data-testid="app-detail-workflow-components-flow-nodes-node-extract--23"
              ></QuestionTip>
            </Flex>

            <Textarea
              rows={5}
              bg={'myGray.50'}
              placeholder={'apple\npeach\nwatermelon'}
              {...register('enum')}
              data-testid="app-detail-workflow-components-flow-nodes-node-extract--24"
            />
          </Box>
        )}
      </ModalBody>

      <ModalFooter data-testid="app-detail-workflow-components-flow-nodes-node-extract--25">
        <Button
          onClick={handleSubmit(onSubmit)}
          data-testid="app-detail-workflow-components-flow-nodes-node-extract--26"
        >
          {t('common:Confirm')}
        </Button>
      </ModalFooter>
    </MyModal>
  );
};

export default React.memo(ExtractFieldModal);
