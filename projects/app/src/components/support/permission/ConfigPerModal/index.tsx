import React, { useState, useEffect } from 'react';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { useTranslation } from 'next-i18next';
import CollaboratorContextProvider, {
  type MemberManagerInputPropsType
} from '../MemberManager/context';
import {
  Box,
  Button,
  Flex,
  HStack,
  ModalBody,
  ModalFooter,
  Radio,
  RadioGroup,
  Stack,
  useDisclosure
} from '@chakra-ui/react';
import Avatar from '@fastgpt/web/components/common/Avatar';
import MyIcon from '@fastgpt/web/components/common/Icon';
import ResumeInherit from '../ResumeInheritText';
import { ChangeOwnerModal } from '../ChangeOwnerModal';
import type {
  CollaboratorItemDetailType,
  CollaboratorItemType
} from '@fastgpt/global/support/permission/collaborator';
import { PermissionEffectScopeEnum } from '@fastgpt/global/support/permission/constant';
import { useToast } from '@fastgpt/web/hooks/useToast';
import { getErrText } from '@fastgpt/global/common/error/utils';

export type ConfigPerModalProps = {
  avatar?: string;
  name: string;

  managePer: MemberManagerInputPropsType;
  isInheritPermission?: boolean;
  resumeInheritPermission?: () => void;
  hasParent?: boolean;
  refetchResource?: () => void;
  onChangeOwner?: (tmbId: string) => Promise<unknown>;
  showEffectScope?: boolean;
  effectScope?: PermissionEffectScopeEnum;
  onConfirmPermission?: (props: {
    collaborators: CollaboratorItemType[];
    permissionEffectScope?: PermissionEffectScopeEnum;
  }) => Promise<void>;
};

const ConfigPerModal = ({
  avatar,
  name,
  managePer,
  isInheritPermission,
  resumeInheritPermission,
  hasParent,
  onClose,
  refetchResource,
  onChangeOwner,
  showEffectScope,
  effectScope = PermissionEffectScopeEnum.allChildren,
  onConfirmPermission
}: ConfigPerModalProps & {
  onClose: () => void;
}) => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const {
    isOpen: isChangeOwnerModalOpen,
    onOpen: onOpenChangeOwnerModal,
    onClose: onCloseChangeOwnerModal
  } = useDisclosure();

  const [localEffectScope, setLocalEffectScope] = useState<PermissionEffectScopeEnum | undefined>(
    effectScope
  );
  useEffect(() => {
    setLocalEffectScope(effectScope);
  }, [effectScope]);

  return (
    <>
      <MyModal
        isOpen
        onClose={onClose}
        title={t('common:permission.Permission config')}
        data-testid="support-permission-config-per-modal-index-modal-1"
      >
        <CollaboratorContextProvider
          {...managePer}
          refetchResource={refetchResource}
          isInheritPermission={isInheritPermission}
          hasParent={hasParent}
          data-testid="support-permission-config-per-modal-index-collaboratorcont"
        >
          {({ MemberListCard, onOpenManageModal, collaboratorList, refetchCollaboratorList }) => (
            <>
              <ModalBody data-testid="support-permission-config-per-modal-index-modal-body-1">
                {/* 资源信息 */}
                <HStack data-testid="support-permission-config-per-modal-index-hstack-1">
                  <Avatar
                    src={avatar}
                    w={'1.75rem'}
                    borderRadius={'md'}
                    data-testid="support-permission-config-per-modal-index-avatar-1"
                  />
                  <Box data-testid="support-permission-config-per-modal-index-box-1">{name}</Box>
                </HStack>

                {/* 继承权限提示 */}
                {!isInheritPermission && hasParent && (
                  <Box mt={3} data-testid="support-permission-config-per-modal-index-box-2">
                    <ResumeInherit
                      onResume={resumeInheritPermission}
                      data-testid="support-permission-config-per-modal-index-resumeinherit-el"
                    />
                  </Box>
                )}

                {/* 生效范围 */}
                {showEffectScope && (
                  <Box mt={4} data-testid="support-permission-config-per-modal-index-box-3">
                    <Box
                      fontSize={'12px'}
                      fontWeight={'medium'}
                      mb={2}
                      color={'myWhite.1000'}
                      data-testid="support-permission-config-per-modal-index-box-4"
                    >
                      {t('common:permission.Effect scope')}
                    </Box>
                    <RadioGroup
                      value={localEffectScope}
                      onChange={(val) => setLocalEffectScope(val as PermissionEffectScopeEnum)}
                      data-testid="support-permission-config-per-modal-index-radiogroup-group"
                    >
                      <Stack
                        spacing={1}
                        data-testid="support-permission-config-per-modal-index-stack-1"
                      >
                        <Radio
                          value={PermissionEffectScopeEnum.allChildren}
                          data-testid="support-permission-config-per-modal-index-radio-radio-1"
                        >
                          <Box
                            fontSize={'12px'}
                            py={2}
                            data-testid="support-permission-config-per-modal-index-box-5"
                          >
                            <Box
                              as="span"
                              fontWeight={500}
                              color={'#111824'}
                              data-testid="support-permission-config-per-modal-index-box-6"
                            >
                              {t('common:permission.All children scope')}
                            </Box>
                            <Box
                              as="span"
                              color={'#666666'}
                              data-testid="support-permission-config-per-modal-index-box-7"
                            >
                              {t('common:permission.All children scope desc')}
                            </Box>
                          </Box>
                        </Radio>
                        <Radio
                          value={PermissionEffectScopeEnum.currentOnly}
                          data-testid="support-permission-config-per-modal-index-radio-radio-2"
                        >
                          <Box
                            fontSize={'12px'}
                            py={2}
                            data-testid="support-permission-config-per-modal-index-box-8"
                          >
                            <Box
                              as="span"
                              fontWeight={500}
                              color={'#111824'}
                              data-testid="support-permission-config-per-modal-index-box-9"
                            >
                              {t('common:permission.Current only scope')}
                            </Box>
                            <Box
                              as="span"
                              color={'#666666'}
                              data-testid="support-permission-config-per-modal-index-box-10"
                            >
                              {t('common:permission.Current only scope desc')}
                            </Box>
                          </Box>
                        </Radio>
                      </Stack>
                    </RadioGroup>
                  </Box>
                )}

                {/* 协作者管理 */}
                <Box mt={4} data-testid="support-permission-config-per-modal-index-box-11">
                  <Flex
                    alignItems="center"
                    flexDirection="row"
                    justifyContent="space-between"
                    w="full"
                    data-testid="support-permission-config-per-modal-index-flex-1"
                  >
                    <Box
                      fontSize={'xs'}
                      data-testid="support-permission-config-per-modal-index-box-12"
                    >
                      {t('common:permission.Collaborator')}
                    </Box>
                    <HStack
                      spacing={2}
                      data-testid="support-permission-config-per-modal-index-hstack-2"
                    >
                      {onChangeOwner && (
                        <Button
                          size="xs"
                          variant="whitePrimary"
                          onClick={onOpenChangeOwnerModal}
                          data-testid="support-permission-config-per-modal-index-open-change-owne"
                        >
                          {t('common:permission.change_owner')}
                        </Button>
                      )}
                      <Button
                        size="xs"
                        variant="whitePrimary"
                        onClick={onOpenManageModal}
                        data-testid="support-permission-config-per-modal-index-open-manage-moda"
                      >
                        {t('common:permission.Manage')}
                      </Button>
                    </HStack>
                  </Flex>
                  <MemberListCard
                    mt={2}
                    p={1.5}
                    bg="myGray.100"
                    borderRadius="md"
                    data-testid="support-permission-config-per-modal-index-memberlistcard-l"
                  />
                </Box>
              </ModalBody>

              <ModalFooter data-testid="support-permission-config-per-modal-index-modal-footer-1">
                {onConfirmPermission ? (
                  <HStack
                    spacing={3}
                    data-testid="support-permission-config-per-modal-index-hstack-3"
                  >
                    <Button
                      variant="whiteBase"
                      onClick={onClose}
                      data-testid="support-permission-config-per-modal-index-close-btn"
                    >
                      {t('common:Cancel')}
                    </Button>
                    <Button
                      onClick={() => {
                        const collaborators = collaboratorList.map((clb) => ({
                          ...clb,
                          permission: clb.permission.role
                        })) as CollaboratorItemType[];
                        onConfirmPermission({
                          collaborators,
                          permissionEffectScope: localEffectScope
                        })
                          .then(() => onClose())
                          .catch((err) => {
                            toast({
                              title: getErrText(err),
                              status: 'error'
                            });
                          });
                      }}
                      data-testid="support-permission-config-per-modal-index-btn-1"
                    >
                      {t('common:Confirm')}
                    </Button>
                  </HStack>
                ) : (
                  <Button
                    variant="whiteBase"
                    onClick={onClose}
                    data-testid="support-permission-config-per-modal-index-close-btn-1"
                  >
                    {t('common:Close')}
                  </Button>
                )}
              </ModalFooter>

              {isChangeOwnerModalOpen && onChangeOwner && (
                <ChangeOwnerModal
                  onClose={() => {
                    onCloseChangeOwnerModal();
                    refetchCollaboratorList();
                  }}
                  avatar={avatar}
                  name={name}
                  onChangeOwner={onChangeOwner}
                  data-testid="support-permission-config-per-modal-index-changeownermodal"
                />
              )}
            </>
          )}
        </CollaboratorContextProvider>
      </MyModal>
    </>
  );
};

export default ConfigPerModal;
