import React, { useState } from 'react';
import {
  Box,
  Button,
  Checkbox,
  Flex,
  Grid,
  HStack,
  Input,
  ModalBody,
  ModalFooter,
  Table,
  TableContainer,
  Tbody,
  Td,
  Th,
  Thead,
  Tr,
  useDisclosure
} from '@chakra-ui/react';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { type McpAppType } from '@fastgpt/global/support/mcp/type';
import { useTranslation } from 'next-i18next';
import { useFieldArray, useForm } from 'react-hook-form';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import MyIconButton from '@fastgpt/web/components/common/Icon/button';
import EmptyTip from '@fastgpt/web/components/common/EmptyTip';
import SearchInput from '@fastgpt/web/components/common/Input/SearchInput';
import Path from '@/components/common/folder/Path';
import Avatar from '@fastgpt/web/components/common/Avatar';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { getAppBasicInfoByIds, getMyApps } from '@/web/core/app/api';
import { type ParentIdType } from '@fastgpt/global/common/parentFolder/type';
import { getAppFolderPath } from '@/web/core/app/api/app';
import { AppFolderTypeList } from '@fastgpt/global/core/app/constants';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { postCreateMcpServer, putUpdateMcpServer } from '../../../web/support/mcp/api';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';

export type EditMcForm = {
  id?: string;
  name: string;
  apps: McpAppType[];
};

export const defaultForm: EditMcForm = {
  name: '',
  apps: []
};

const SelectAppModal = ({
  selectedApps,
  onClose,
  onConfirm
}: {
  selectedApps: McpAppType[];
  onClose: () => void;
  onConfirm: (e: McpAppType[]) => void;
}) => {
  const { t } = useTranslation();

  const [selectedList, setSelectedList] = useState<
    {
      appId: string;
      toolName: string;
      appName: string;
      avatar: string;
      description: string;
    }[]
  >([]);

  // Load selected app
  useRequest(() => getAppBasicInfoByIds(selectedApps.map((item) => item.appId)), {
    manual: false,
    onSuccess: (data) => {
      setSelectedList(
        data.map((item) => ({
          appId: item.id,
          toolName: item.name,
          appName: item.name,
          avatar: item.avatar,
          description: selectedApps.find((app) => app.appId === item.id)?.description || ''
        }))
      );
    }
  });

  // Load all apps
  const [searchKey, setSearchKey] = useState('');
  const [parentId, setParentId] = useState<ParentIdType>('');

  const { data: apps = [], loading: loadingApps } = useRequest(
    () =>
      getMyApps({
        searchKey,
        parentId
      }),
    {
      manual: false,
      refreshDeps: [searchKey, parentId],
      throttleWait: 200
    }
  );
  const { data: paths = [] } = useRequest(
    () => getAppFolderPath({ sourceId: parentId, type: 'current' }),
    {
      manual: false,
      refreshDeps: [parentId]
    }
  );

  const isLoading = loadingApps;

  return (
    <MyModal
      isOpen
      onClose={onClose}
      iconSrc={'modal/AddClb'}
      title={t('dashboard_mcp:select_app')}
      minW="800px"
      maxW={'60vw'}
      h={'100%'}
      maxH={'90vh'}
      isCentered
      isLoading={isLoading}
      data-testid="dashboard-mcp-edit-modal-modal-1"
    >
      <ModalBody flex={'1'} data-testid="dashboard-mcp-edit-modal-modal-body-1">
        <Grid
          border="1px solid"
          borderColor="myGray.200"
          borderRadius="0.5rem"
          gridTemplateColumns="1fr 1fr"
          h={'100%'}
          data-testid="dashboard-mcp-edit-modal-grid-1"
        >
          <Flex
            h={'100%'}
            flexDirection="column"
            borderRight="1px solid"
            borderColor="myGray.200"
            p="4"
            data-testid="dashboard-mcp-edit-modal-flex-1"
          >
            <SearchInput
              placeholder={t('dashboard_mcp:search_app')}
              bgColor="myGray.50"
              onChange={(e) => setSearchKey(e.target.value)}
              data-testid="dashboard-mcp-edit-modal-search-1"
            />

            {paths.length > 0 && !searchKey && (
              <Box mt={3} data-testid="dashboard-mcp-edit-modal-box-1">
                <Path
                  paths={paths}
                  hoverStyle={{ bg: 'myGray.200' }}
                  onClick={setParentId}
                  data-testid="dashboard-mcp-edit-modal-path-el-1"
                />
              </Box>
            )}

            <Box
              mt="3"
              overflow={'auto'}
              flex={'1 0 0'}
              h={0}
              data-testid="dashboard-mcp-edit-modal-box-2"
            >
              {apps.map((item) => {
                const selected = selectedList.some((app) => app.appId === item._id);
                const isFolder = AppFolderTypeList.includes(item.type);

                const handleItemClick = () => {
                  if (isFolder) {
                    setParentId(item._id);
                  } else if (selected) {
                    setSelectedList((state) => state.filter((app) => app.appId !== item._id));
                  } else {
                    setSelectedList((state) => [
                      ...state,
                      {
                        appId: item._id,
                        toolName: item.name,
                        appName: item.name,
                        avatar: item.avatar,
                        description: item.intro
                      }
                    ]);
                  }
                };

                return (
                  <HStack
                    key={item._id}
                    py={2}
                    px={3}
                    borderRadius={'md'}
                    cursor={'pointer'}
                    _hover={{
                      bg: 'myGray.100'
                    }}
                    onClick={handleItemClick}
                    data-testid="dashboard-mcp-edit-modal-hstack-1"
                  >
                    <Flex
                      alignItems={'center'}
                      w={'1.25rem'}
                      onClick={(e) => e.stopPropagation()}
                      data-testid="dashboard-mcp-edit-modal-flex-2"
                    >
                      {!isFolder && (
                        <Checkbox
                          isChecked={selected}
                          onChange={handleItemClick}
                          data-testid="dashboard-mcp-edit-modal-checkbox-1"
                        />
                      )}
                    </Flex>
                    <Avatar
                      src={item.avatar}
                      w="1.5rem"
                      borderRadius={'sm'}
                      data-testid="dashboard-mcp-edit-modal-avatar-1"
                    />
                    <Box data-testid="dashboard-mcp-edit-modal-box-3">{item.name}</Box>
                  </HStack>
                );
              })}
            </Box>
          </Flex>

          <Flex
            h={'100%'}
            p="4"
            flexDirection="column"
            data-testid="dashboard-mcp-edit-modal-flex-3"
          >
            <Box data-testid="dashboard-mcp-edit-modal-box-4">
              {`${t('dashboard_mcp:has_chosen')}: `}
              {selectedList.length}
            </Box>
            <Flex
              flexDirection="column"
              mt="2"
              gap={1}
              overflow={'auto'}
              flex={'1 0 0'}
              h={0}
              data-testid="dashboard-mcp-edit-modal-flex-4"
            >
              {selectedList.map((item) => {
                return (
                  <HStack
                    key={item.appId}
                    py={2}
                    px={3}
                    borderRadius={'md'}
                    cursor={'pointer'}
                    _hover={{
                      bg: 'myGray.100'
                    }}
                    data-testid="dashboard-mcp-edit-modal-hstack-2"
                  >
                    <Avatar
                      src={item.avatar}
                      w="1.5rem"
                      borderRadius={'sm'}
                      data-testid="dashboard-mcp-edit-modal-avatar-2"
                    />
                    <Box ml="2" flex={'1 0 0'} data-testid="dashboard-mcp-edit-modal-box-5">
                      {item.toolName}
                    </Box>
                    <MyIcon
                      name="common/closeLight"
                      w="1rem"
                      cursor={'pointer'}
                      _hover={{
                        color: 'red.600'
                      }}
                      onClick={() => {
                        setSelectedList((state) => state.filter((app) => app.appId !== item.appId));
                      }}
                      data-testid="dashboard-mcp-edit-modal-commonclose-light-icon"
                    />
                  </HStack>
                );
              })}
            </Flex>
          </Flex>
        </Grid>
      </ModalBody>
      <ModalFooter data-testid="dashboard-mcp-edit-modal-modal-footer-1">
        <Button
          ml="4"
          h={'32px'}
          onClick={() => onConfirm(selectedList)}
          data-testid="dashboard-mcp-edit-modal-btn-1"
        >
          {t('common:Confirm')}
        </Button>
      </ModalFooter>
    </MyModal>
  );
};

const EditMcpModal = ({
  editMcp,
  onClose,
  onSuccess
}: {
  editMcp: EditMcForm;
  onClose: () => void;
  onSuccess: () => void;
}) => {
  const { t } = useTranslation();
  const isEdit = !!editMcp.id;
  const {
    isOpen: isOpenSelectApp,
    onOpen: onOpenSelectApp,
    onClose: onCloseSelectApp
  } = useDisclosure();

  const { register, handleSubmit, control } = useForm({
    defaultValues: editMcp
  });

  const {
    fields: apps,
    replace: replaceSelectedApps,
    remove
  } = useFieldArray({
    control,
    name: 'apps'
  });

  const { runAsync: createMcp, loading: loadingCreate } = useRequest(
    (data: EditMcForm) =>
      postCreateMcpServer({
        name: data.name,
        apps: data.apps.map((item) => ({
          appId: item.appId,
          toolName: item.toolName,
          appName: item.appName,
          description: item.description
        }))
      }),
    {
      manual: true,
      successToast: t('common:create_success'),
      onSuccess
    }
  );
  const { runAsync: updateMcp, loading: loadingUpdate } = useRequest(
    (data: EditMcForm) =>
      putUpdateMcpServer({
        id: data.id!,
        name: data.name,
        apps: data.apps.map((item) => ({
          appId: item.appId,
          toolName: item.toolName,
          appName: item.appName,
          description: item.description
        }))
      }),
    {
      manual: true,
      successToast: t('common:update_success'),
      onSuccess
    }
  );
  const isConfirming = loadingCreate || loadingUpdate;

  return (
    <>
      <MyModal
        iconSrc="key"
        title={isEdit ? t('dashboard_mcp:edit_mcp') : t('dashboard_mcp:create_mcp')}
        w={'100%'}
        maxW={['90vw', '800px']}
        isOpen
        onClose={onClose}
        data-testid="dashboard-mcp-edit-modal-modal-2"
      >
        <ModalBody data-testid="dashboard-mcp-edit-modal-modal-body-2">
          <Box data-testid="dashboard-mcp-edit-modal-box-6">
            <FormLabel required mb={0.5} data-testid="dashboard-mcp-edit-modal-form-label-1">
              {t('common:input_name')}
            </FormLabel>
            <Input
              {...register('name', { required: true })}
              bg={'myGray.50'}
              data-testid="dashboard-mcp-edit-modal-input-el-1"
            />
          </Box>
          <Box mt={6} data-testid="dashboard-mcp-edit-modal-box-7">
            <Flex
              justifyContent={'space-between'}
              alignItems={'center'}
              data-testid="dashboard-mcp-edit-modal-flex-5"
            >
              <FormLabel data-testid="dashboard-mcp-edit-modal-form-label-2">
                {t('dashboard_mcp:apps')}
              </FormLabel>
              <Button
                variant={'whiteBase'}
                size={'sm'}
                onClick={onOpenSelectApp}
                data-testid="dashboard-mcp-edit-modal-open-select-app-btn"
              >
                {t('dashboard_mcp:manage_app')}
              </Button>
            </Flex>
            <TableContainer
              mt={2}
              position={'relative'}
              data-testid="dashboard-mcp-edit-modal-table-container-1"
            >
              <Table data-testid="dashboard-mcp-edit-modal-table-1">
                <Thead data-testid="dashboard-mcp-edit-modal-thead-1">
                  <Tr data-testid="dashboard-mcp-edit-modal-tr-1">
                    <Th data-testid="dashboard-mcp-edit-modal-th-1">
                      {t('dashboard_mcp:tool_name')}
                      <QuestionTip
                        label={t('dashboard_mcp:tool_name_tip')}
                        data-testid="dashboard-mcp-edit-modal-question-tip-1"
                      />
                    </Th>
                    <Th data-testid="dashboard-mcp-edit-modal-th-2">
                      {t('dashboard_mcp:app_name')}
                    </Th>
                    <Th data-testid="dashboard-mcp-edit-modal-th-3">
                      {t('dashboard_mcp:app_description')}
                    </Th>
                    <Th data-testid="dashboard-mcp-edit-modal-th-4"></Th>
                  </Tr>
                </Thead>
                <Tbody fontSize={'sm'} data-testid="dashboard-mcp-edit-modal-tbody-1">
                  {apps.map((app, index) => {
                    return (
                      <Tr
                        key={app.id}
                        fontWeight={500}
                        fontSize={'mini'}
                        color={'myGray.900'}
                        data-testid="dashboard-mcp-edit-modal-tr-2"
                      >
                        <Td data-testid="dashboard-mcp-edit-modal-td-1">
                          <Input
                            {...register(`apps.${index}.toolName`, { required: true })}
                            placeholder={t('dashboard_mcp:tool_name_placeholder')}
                            bg={'myGray.50'}
                            w={'100%'}
                            data-testid="dashboard-mcp-edit-modal-input-el-2"
                          />
                        </Td>
                        <Td data-testid="dashboard-mcp-edit-modal-td-2">{app.appName}</Td>
                        <Td data-testid="dashboard-mcp-edit-modal-td-3">
                          <Input
                            {...register(`apps.${index}.description`, { required: true })}
                            bg={'myGray.50'}
                            w={'100%'}
                            data-testid="dashboard-mcp-edit-modal-input-el-3"
                          />
                        </Td>
                        <Td data-testid="dashboard-mcp-edit-modal-td-4">
                          <Flex
                            justifyContent={'flex-end'}
                            data-testid="dashboard-mcp-edit-modal-flex-6"
                          >
                            <MyIconButton
                              icon="delete"
                              hoverColor={'red.600'}
                              onClick={() => remove(index)}
                              color={'myGray.600'}
                              data-testid="dashboard-mcp-edit-modal-delete-icon-btn"
                            />
                          </Flex>
                        </Td>
                      </Tr>
                    );
                  })}
                </Tbody>
              </Table>
              {apps.length === 0 && <EmptyTip data-testid="dashboard-mcp-edit-modal-empty-tip-1" />}
            </TableContainer>
          </Box>
        </ModalBody>
        <ModalFooter data-testid="dashboard-mcp-edit-modal-modal-footer-2">
          <Button
            variant={'whiteBase'}
            mr={4}
            onClick={onClose}
            data-testid="dashboard-mcp-edit-modal-close-btn"
          >
            {t('common:Cancel')}
          </Button>
          <Button
            isLoading={isConfirming}
            variant={'primary'}
            isDisabled={apps.length === 0}
            onClick={handleSubmit((data) => {
              if (isEdit) {
                return updateMcp(data);
              }
              return createMcp(data);
            })}
            data-testid="dashboard-mcp-edit-modal-submit-btn"
          >
            {t('common:Confirm')}
          </Button>
        </ModalFooter>
      </MyModal>

      {isOpenSelectApp && (
        <SelectAppModal
          selectedApps={apps}
          onClose={onCloseSelectApp}
          onConfirm={(e) => {
            replaceSelectedApps(
              e.map((item) => ({
                appId: item.appId,
                toolName: item.toolName,
                appName: item.appName,
                description: item.description
              }))
            );
            onCloseSelectApp();
          }}
          data-testid="dashboard-mcp-edit-modal-selectappmodal-modal-1"
        />
      )}
    </>
  );
};

export default EditMcpModal;
