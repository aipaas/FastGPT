import { Box, ModalBody, useDisclosure } from '@chakra-ui/react';
import Markdown from '@/components/Markdown';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { getDocPath } from '@/web/common/system/doc';
import React, { useCallback } from 'react';

const UseGuideModal = ({
  children,
  title,
  iconSrc,
  text,
  link
}: {
  children: ({ onClick }: { onClick: () => void }) => React.ReactNode;
  title?: string;
  iconSrc?: string;
  text?: string;
  link?: string;
}) => {
  const { isOpen, onOpen, onClose } = useDisclosure();
  const onClick = useCallback(() => {
    if (link) {
      return window.open(getDocPath(link), '_blank');
    }
    if (text) {
      return onOpen();
    }
  }, [link, text, onOpen]);

  return (
    <>
      {children({ onClick })}
      {isOpen && (
        <MyModal
          isOpen
          iconSrc={iconSrc}
          title={title}
          onClose={onClose}
          minW={'600px'}
          data-testid="common-modal-use-guide-modal-modal-1"
        >
          <ModalBody data-testid="common-modal-use-guide-modal-modal-body-1">
            <Box
              border={'base'}
              borderRadius={'10px'}
              p={4}
              minH={'500px'}
              data-testid="common-modal-use-guide-modal-box-1"
            >
              <Markdown source={text} data-testid="common-modal-use-guide-modal-markdown-1" />
            </Box>
          </ModalBody>
        </MyModal>
      )}
    </>
  );
};

export default React.memo(UseGuideModal);
