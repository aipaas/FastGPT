import { getOrgList, putMoveOrg } from '@/web/support/user/team/org/api';
import { Button, ModalBody, ModalFooter } from '@chakra-ui/react';
import type { OrgListItemType, OrgType } from '@fastgpt/global/support/user/team/org/type';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { useTranslation } from 'next-i18next';
import { useMemo, useState } from 'react';
import OrgTree from './OrgTree';
import { useUserStore } from '@/web/support/user/useUserStore';
import useOrg from '@/web/support/user/team/org/hooks/useOrg';

function OrgMoveModal({
  movingOrg,
  onClose,
  onSuccess
}: {
  movingOrg: OrgListItemType;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const { t } = useTranslation();
  const [selectedOrg, setSelectedOrg] = useState<OrgListItemType>();

  const { runAsync: onMoveOrg, loading } = useRequest(putMoveOrg, {
    onSuccess: () => {
      onClose();
      onSuccess();
    }
  });

  return (
    <MyModal
      isOpen
      onClose={onClose}
      title={t('account_team:move_org')}
      iconSrc="common/file/move"
      iconColor="primary.600"
      data-testid="account-team-org-manage-org-move-modal-modal-1"
    >
      <ModalBody data-testid="account-team-org-manage-org-move-modal-modal-body-1">
        <OrgTree
          selectedOrg={selectedOrg}
          setSelectedOrg={setSelectedOrg}
          movingOrg={movingOrg}
          data-testid="account-team-org-manage-org-move-modal-orgtree-el-1"
        />
      </ModalBody>
      <ModalFooter data-testid="account-team-org-manage-org-move-modal-modal-footer-1">
        <Button
          isDisabled={!selectedOrg}
          isLoading={loading}
          onClick={() => {
            if (!selectedOrg) return;
            return onMoveOrg({
              orgId: movingOrg._id,
              targetOrgId: selectedOrg._id
            });
          }}
          data-testid="account-team-org-manage-org-move-modal-btn-1"
        >
          {t('common:Confirm')}
        </Button>
      </ModalFooter>
    </MyModal>
  );
}

export default OrgMoveModal;
