import { Box, Button, Flex } from '@chakra-ui/react';
import MyPopover from '@fastgpt/web/components/common/MyPopover';
import { useTranslation } from 'next-i18next';
import type { AppLogKeysEnum } from '@fastgpt/global/core/app/logs/constants';
import {
  AppLogKeysEnumMap,
  AssistantAppLogKeysEnumMap
} from '@fastgpt/global/core/app/logs/constants';
import type {
  DraggableProvided,
  DraggableStateSnapshot
} from '@fastgpt/web/components/common/DndDrag';
import DndDrag, { Draggable } from '@fastgpt/web/components/common/DndDrag';
import MyIcon from '@fastgpt/web/components/common/Icon';
import React from 'react';
import type { AppLogKeysType } from '@fastgpt/global/core/app/logs/type';
import type { SetState } from 'ahooks/lib/createUseStorageState';

const LogKeysConfigPopover = ({
  logKeysList,
  setLogKeysList,
  isAssistant = false
}: {
  logKeysList: AppLogKeysType[];
  setLogKeysList: (value: SetState<AppLogKeysType[]>) => void;
  isAssistant?: boolean;
}) => {
  const { t } = useTranslation();
  return (
    <MyPopover
      placement="bottom-end"
      w={'300px'}
      closeOnBlur={true}
      trigger="click"
      Trigger={
        <Button
          h="36px"
          variant={'whiteBase'}
          boxShadow={'none'}
          color="myWhite.1000"
          rounded={'4px'}
          data-testid="app-detail-logs-log-keys-config-popover-button-el-1"
        >
          {t('app:logs_key_config')}
        </Button>
      }
      data-testid="app-detail-logs-log-keys-config-popover-tapplogs_key_config-"
    >
      {({ onClose }) => {
        return (
          <Box
            p={4}
            overflowY={'auto'}
            maxH={['300px', '500px']}
            data-testid="app-detail-logs-log-keys-config-popover-box-1"
          >
            <DndDrag<AppLogKeysType>
              onDragEndCb={setLogKeysList}
              dataList={logKeysList}
              renderClone={(provided, snapshot, rubric) => (
                <DragItem
                  item={logKeysList[rubric.source.index]}
                  provided={provided}
                  snapshot={snapshot}
                  logKeys={logKeysList}
                  setLogKeys={setLogKeysList}
                  isAssistant={isAssistant}
                  data-testid="app-detail-logs-log-keys-config-popover-dragitem-item-1"
                />
              )}
            >
              {({ provided }) => (
                <Box
                  {...provided.droppableProps}
                  ref={provided.innerRef}
                  data-testid="app-detail-logs-log-keys-config-popover-box-2"
                >
                  {logKeysList.map((item, index) => (
                    <Draggable
                      key={item.key}
                      draggableId={item.key}
                      index={index}
                      data-testid="app-detail-logs-log-keys-config-popover-draggable-el-1"
                    >
                      {(provided, snapshot) => (
                        <>
                          <DragItem
                            item={item}
                            provided={provided}
                            snapshot={snapshot}
                            logKeys={logKeysList}
                            setLogKeys={setLogKeysList}
                            isAssistant={isAssistant}
                            data-testid="app-detail-logs-log-keys-config-popover-dragitem-item-2"
                          />
                          {index !== logKeysList.length - 1 && (
                            <Box
                              h={'1px'}
                              bg={'myGray.200'}
                              data-testid="app-detail-logs-log-keys-config-popover-box-3"
                            />
                          )}
                        </>
                      )}
                    </Draggable>
                  ))}
                </Box>
              )}
            </DndDrag>
          </Box>
        );
      }}
    </MyPopover>
  );
};

export default LogKeysConfigPopover;

const DragItem = ({
  item,
  provided,
  snapshot,
  logKeys,
  setLogKeys,
  isAssistant = false
}: {
  item: AppLogKeysType;
  provided: DraggableProvided;
  snapshot: DraggableStateSnapshot;
  logKeys: AppLogKeysType[];
  setLogKeys: (logKeys: AppLogKeysType[]) => void;
  isAssistant?: boolean;
}) => {
  const { t } = useTranslation();

  return (
    <Flex
      ref={provided.innerRef}
      {...provided.draggableProps}
      style={{
        ...provided.draggableProps.style,
        opacity: snapshot.isDragging ? 0.8 : 1
      }}
      alignItems={'center'}
      py={1}
      data-testid="app-detail-logs-log-keys-config-popover-flex-1"
    >
      <Box
        {...provided.dragHandleProps}
        data-testid="app-detail-logs-log-keys-config-popover-box-4"
      >
        <MyIcon
          name={'drag'}
          p={2}
          borderRadius={'md'}
          _hover={{ color: 'primary.600' }}
          w={'12px'}
          color={'myGray.600'}
          data-testid="app-detail-logs-log-keys-config-popover-icon-1"
        />
      </Box>
      <Box
        fontSize={'14px'}
        color={'myGray.900'}
        data-testid="app-detail-logs-log-keys-config-popover-box-5"
      >
        {t(
          (
            (isAssistant ? AssistantAppLogKeysEnumMap : AppLogKeysEnumMap) as Record<
              AppLogKeysEnum,
              string
            >
          )[item.key]
        )}
      </Box>
      <Box flex={1} data-testid="app-detail-logs-log-keys-config-popover-box-6" />
      {item.enable ? (
        <MyIcon
          name={'visible'}
          borderRadius={'md'}
          w={4}
          p={1}
          cursor={'pointer'}
          color={'primary.600'}
          _hover={{ bg: 'myGray.50' }}
          onClick={() => {
            setLogKeys(
              logKeys.map((key) => (key.key === item.key ? { ...key, enable: false } : key))
            );
          }}
          data-testid="app-detail-logs-log-keys-config-popover-icon-2"
        />
      ) : (
        <MyIcon
          name={'invisible'}
          borderRadius={'md'}
          w={4}
          p={1}
          cursor={'pointer'}
          _hover={{ bg: 'myGray.50' }}
          onClick={() => {
            setLogKeys(
              logKeys.map((key) => (key.key === item.key ? { ...key, enable: true } : key))
            );
          }}
          data-testid="app-detail-logs-log-keys-config-popover-icon-3"
        />
      )}
    </Flex>
  );
};
