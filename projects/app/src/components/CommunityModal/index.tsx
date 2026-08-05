import React from 'react';
import { Button, ModalFooter, ModalBody } from '@chakra-ui/react';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { useTranslation } from 'next-i18next';
import Markdown from '../Markdown';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import { useUserStore } from '@/web/support/user/useUserStore';

const CommunityModal = ({ onClose }: { onClose: () => void }) => {
  const { t } = useTranslation();
  const { feConfigs } = useSystemStore();
  const { userInfo } = useUserStore();
  const isWecomTeam = !!userInfo?.team.isWecomTeam;

  return (
    <MyModal
      isOpen={true}
      onClose={onClose}
      iconSrc="modal/concat"
      title={t('common:system.Concat us')}
      data-testid="community-modal-index-modal-1"
    >
      <ModalBody textAlign={'center'} data-testid="community-modal-index-modal-body-1">
        {isWecomTeam ? (
          t('common:wecom_email_contact', { email: 'archer@fastgpt.io' })
        ) : (
          <Markdown
            source={feConfigs?.concatMd || ''}
            data-testid="community-modal-index-markdown-1"
          />
        )}
      </ModalBody>

      <ModalFooter data-testid="community-modal-index-modal-footer-1">
        <Button
          variant={'whiteBase'}
          onClick={onClose}
          data-testid="community-modal-index-close-btn"
        >
          {t('common:Close')}
        </Button>
      </ModalFooter>
    </MyModal>
  );
};

export default CommunityModal;
