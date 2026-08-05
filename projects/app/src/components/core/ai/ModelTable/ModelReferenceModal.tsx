import {
  Box,
  Button,
  ModalBody,
  ModalFooter,
  Table,
  TableContainer,
  Tbody,
  Td,
  Th,
  Thead,
  Tr
} from '@chakra-ui/react';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { useTranslation } from 'next-i18next';
import type { ModelReference } from '@fastgpt/service/support/permission/model/reference';

const ModelReferenceModal = ({
  isOpen,
  references,
  onClose
}: {
  isOpen: boolean;
  references: ModelReference[];
  onClose: () => void;
}) => {
  const { t } = useTranslation();

  return (
    <MyModal
      isOpen={isOpen}
      onClose={onClose}
      title={t('common:Notice')}
      maxW="400px"
      data-testid="core-ai-model-table-model-reference-modal-modal-1"
    >
      <ModalBody px={7} data-testid="core-ai-model-table-model-reference-modal-modal-body-1">
        <Box
          fontSize="14px"
          color="myGray.700"
          mb={4}
          data-testid="core-ai-model-table-model-reference-modal-box-1"
        >
          {t('account_model:model_referenced_by_resources')}
        </Box>
        <TableContainer
          maxH="400px"
          overflowY="auto"
          data-testid="core-ai-model-table-model-reference-modal-table-container-1"
        >
          <Table fontSize="sm" data-testid="core-ai-model-table-model-reference-modal-table-1">
            <Thead data-testid="core-ai-model-table-model-reference-modal-thead-1">
              <Tr data-testid="core-ai-model-table-model-reference-modal-tr-1">
                <Th data-testid="core-ai-model-table-model-reference-modal-th-1">
                  {t('common:resource_type')}
                </Th>
                <Th data-testid="core-ai-model-table-model-reference-modal-th-2">
                  {t('common:resource_name')}
                </Th>
                <Th data-testid="core-ai-model-table-model-reference-modal-th-3">
                  {t('common:creator')}
                </Th>
              </Tr>
            </Thead>
            <Tbody data-testid="core-ai-model-table-model-reference-modal-tbody-1">
              {references.map((ref, i) => (
                <Tr key={i} data-testid="core-ai-model-table-model-reference-modal-tr-2">
                  <Td data-testid="core-ai-model-table-model-reference-modal-td-1">
                    {ref.resourceType === 'app'
                      ? t('app:application')
                      : t('common:core.dataset.Dataset')}
                  </Td>
                  <Td data-testid="core-ai-model-table-model-reference-modal-td-2">
                    {ref.resourceName}
                  </Td>
                  <Td data-testid="core-ai-model-table-model-reference-modal-td-3">
                    {ref.creatorName}
                  </Td>
                </Tr>
              ))}
            </Tbody>
          </Table>
        </TableContainer>
      </ModalBody>
      <ModalFooter
        px={6}
        pt={2}
        data-testid="core-ai-model-table-model-reference-modal-modal-footer-1"
      >
        <Button
          variant="whiteBase"
          onClick={onClose}
          data-testid="core-ai-model-table-model-reference-modal-close-btn"
        >
          {t('common:Cancel')}
        </Button>
      </ModalFooter>
    </MyModal>
  );
};

export default ModelReferenceModal;
