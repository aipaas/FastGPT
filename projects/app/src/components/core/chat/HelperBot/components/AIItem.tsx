import React, { useMemo } from 'react';
import type { HelperBotChatItemSiteType } from '@fastgpt/global/core/chat/helperBot/type';
import {
  Box,
  Accordion,
  AccordionButton,
  AccordionIcon,
  AccordionItem,
  AccordionPanel,
  Flex,
  HStack,
  Button
} from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';
import MyIcon from '@fastgpt/web/components/common/Icon';
import Markdown from '@/components/Markdown';
import type { UserInputInteractive } from '@fastgpt/global/core/workflow/template/system/interactive/type';
import { Controller, useForm } from 'react-hook-form';
import { nodeInputTypeToInputType } from '@/components/core/app/formRender/utils';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import InputRender from '@/components/core/app/formRender';
import ChatAvatar from '@/components/core/chat/ChatContainer/ChatBox/components/ChatAvatar';
import { ChatRoleEnum } from '@fastgpt/global/core/chat/constants';

const accordionButtonStyle = {
  w: 'auto',
  bg: 'white',
  borderRadius: 'md',
  borderWidth: '1px',
  borderColor: 'myGray.200',
  boxShadow: '1',
  pl: 3,
  pr: 2.5,
  _hover: {
    bg: 'auto'
  }
};
const RenderResoningContent = React.memo(function RenderResoningContent({
  content,
  isChatting,
  isLastResponseValue
}: {
  content: string;
  isChatting: boolean;
  isLastResponseValue: boolean;
}) {
  const { t } = useTranslation();
  const showAnimation = isChatting && isLastResponseValue;

  return (
    <Accordion
      allowToggle
      defaultIndex={isLastResponseValue ? 0 : undefined}
      data-testid="core-chat-helper-bot-components-aiitem-accordion-1"
    >
      <AccordionItem
        borderTop={'none'}
        borderBottom={'none'}
        data-testid="core-chat-helper-bot-components-aiitem-accordion-item-1"
      >
        <AccordionButton
          {...accordionButtonStyle}
          py={1}
          data-testid="core-chat-helper-bot-components-aiitem-accordion-btn-1"
        >
          <HStack mr={2} spacing={1} data-testid="core-chat-helper-bot-components-aiitem-hstack-1">
            <MyIcon
              name={'core/chat/think'}
              w={'0.85rem'}
              data-testid="core-chat-helper-bot-components-aiitem-icon-1"
            />
            <Box fontSize={'sm'} data-testid="core-chat-helper-bot-components-aiitem-box-1">
              {t('chat:ai_reasoning')}
            </Box>
          </HStack>

          {showAnimation && (
            <MyIcon
              name={'common/loading'}
              w={'0.85rem'}
              data-testid="core-chat-helper-bot-components-aiitem-icon-2"
            />
          )}
          <AccordionIcon
            color={'myGray.600'}
            ml={5}
            data-testid="core-chat-helper-bot-components-aiitem-accordion-icon-1"
          />
        </AccordionButton>
        <AccordionPanel
          py={0}
          pr={0}
          pl={3}
          mt={2}
          borderLeft={'2px solid'}
          borderColor={'myGray.300'}
          color={'myGray.500'}
          data-testid="core-chat-helper-bot-components-aiitem-accordion-panel-1"
        >
          <Markdown
            source={content}
            showAnimation={showAnimation}
            data-testid="core-chat-helper-bot-components-aiitem-markdown-1"
          />
        </AccordionPanel>
      </AccordionItem>
    </Accordion>
  );
});
const RenderText = React.memo(function RenderText({
  showAnimation,
  text
}: {
  showAnimation: boolean;
  text: string;
}) {
  const source = useMemo(() => {
    if (!text) return '';

    // Remove quote references if not showing response detail
    return text;
  }, [text]);

  return (
    <Markdown
      source={source}
      showAnimation={showAnimation}
      data-testid="core-chat-helper-bot-components-aiitem-markdown-2"
    />
  );
});
const RenderCollectionForm = React.memo(function RenderCollectionForm({
  isLastValue,
  collectionForm,
  onSubmit,
  showDescription = true
}: {
  isLastValue: boolean;
  collectionForm: UserInputInteractive;
  onSubmit: (formData: string) => void;
  showDescription?: boolean;
}) {
  const { t } = useTranslation();
  const { control, handleSubmit } = useForm();

  const submitted = collectionForm.params.submitted;

  return (
    <Box data-testid="core-chat-helper-bot-components-aiitem-box-2">
      {showDescription && (
        <Box mb={3} data-testid="core-chat-helper-bot-components-aiitem-box-3">
          {collectionForm.params.description}
        </Box>
      )}
      <Flex
        flexDirection={'column'}
        gap={3}
        data-testid="core-chat-helper-bot-components-aiitem-flex-1"
      >
        {collectionForm.params.inputForm.map((input) => {
          const inputType = nodeInputTypeToInputType([input.type]);

          return (
            <Controller
              key={input.key}
              control={control}
              name={input.key}
              render={({ field: { onChange, value }, fieldState: { error } }) => {
                return (
                  <Box data-testid="core-chat-helper-bot-components-aiitem-box-4">
                    <FormLabel
                      whiteSpace={'pre-wrap'}
                      mb={0.5}
                      data-testid="core-chat-helper-bot-components-aiitem-form-label-1"
                    >
                      {input.label}
                    </FormLabel>
                    <InputRender
                      {...input}
                      inputType={inputType}
                      value={value}
                      onChange={onChange}
                      isDisabled={submitted}
                      isInvalid={!!error}
                      isRichText={false}
                      data-testid="core-chat-helper-bot-components-aiitem-inputrender-input-1"
                    />
                  </Box>
                );
              }}
            />
          );
        })}
      </Flex>

      {!submitted && isLastValue && (
        <Flex
          justifyContent={'flex-end'}
          mt={4}
          data-testid="core-chat-helper-bot-components-aiitem-flex-2"
        >
          <Button
            size={'sm'}
            onClick={handleSubmit((data) => {
              // 需要把 label 作为 key
              const dataByLabel = Object.fromEntries(
                collectionForm.params.inputForm.map((input) => [input.label, data[input.key]])
              );
              onSubmit(JSON.stringify(dataByLabel));
            })}
            data-testid="core-chat-helper-bot-components-aiitem-submit-btn"
          >
            {t('common:Submit')}
          </Button>
        </Flex>
      )}
    </Box>
  );
});

const AIItem = ({
  chat,
  isChatting,
  isLastChild,
  onSubmitCollectionForm
}: {
  chat: HelperBotChatItemSiteType;
  isChatting: boolean;
  isLastChild: boolean;
  onSubmitCollectionForm: (formData: string) => void;
}) => {
  const { t } = useTranslation();
  return (
    <Box
      _hover={{
        '& .controler': {
          display: 'flex'
        }
      }}
      data-testid="core-chat-helper-bot-components-aiitem-box-5"
    >
      <Flex
        alignItems={'flex-start'}
        justifyContent={'flex-start'}
        gap={2}
        w={'100%'}
        data-testid="core-chat-helper-bot-components-aiitem-flex-3"
      >
        {/* <ChatAvatar type={ChatRoleEnum.AI} src={'/imgs/bot.svg'}  data-testid="core-chat-helper-bot-components-aiitem-chatavatar-el-1"/> */}
        <Box
          px={4}
          py={3}
          borderRadius={'sm'}
          display="inline-block"
          maxW={['calc(80% - 25px)', 'calc(80% - 40px)']}
          color={'myWhite.1000'}
          data-testid="core-chat-helper-bot-components-aiitem-box-6"
        >
          {chat.value.length === 1 &&
          (!('text' in chat.value[0]) || !chat.value[0].text?.content) ? (
            <RenderText
              showAnimation={true}
              text={t('chat:chat.waiting_for_response')}
              data-testid="core-chat-helper-bot-components-aiitem-rendertext-el-1"
            />
          ) : (
            <>
              {chat.value.map((value, i) => {
                if ('planHint' in value) {
                  return (
                    <RenderText
                      key={i}
                      showAnimation={false}
                      text={t('chat:plan_check_tip')}
                      data-testid="core-chat-helper-bot-components-aiitem-rendertext-el-2"
                    />
                  );
                }
                if ('text' in value && value.text) {
                  return (
                    <RenderText
                      key={i}
                      showAnimation={isChatting && isLastChild}
                      text={value.text.content}
                      data-testid="core-chat-helper-bot-components-aiitem-rendertext-el-3"
                    />
                  );
                }
                if ('reasoning' in value && value.reasoning) {
                  return (
                    <RenderResoningContent
                      key={i}
                      isChatting={isChatting}
                      isLastResponseValue={isLastChild}
                      content={value.reasoning.content}
                      data-testid="core-chat-helper-bot-components-aiitem-renderresoningcontent"
                    />
                  );
                }
                if ('collectionForm' in value && value.collectionForm) {
                  return (
                    <RenderCollectionForm
                      key={i}
                      isLastValue={isLastChild && i === chat.value.length - 1}
                      collectionForm={value.collectionForm}
                      onSubmit={onSubmitCollectionForm}
                      data-testid="core-chat-helper-bot-components-aiitem-rendercollectionform-"
                    />
                  );
                }
              })}
            </>
          )}
        </Box>
      </Flex>
      {/* Controller */}
      <Flex h={'26px'} mt={1} data-testid="core-chat-helper-bot-components-aiitem-flex-4">
        {/* <Flex className="controler" display={['flex', 'none']} alignItems={'center'} gap={1} data-testid="core-chat-helper-bot-components-aiitem-flex-5">
          <MyTooltip label={t('common:Copy')} data-testid="core-chat-helper-bot-components-aiitem-tooltip-1">
            <MyIconButton
              icon="copy"
              color={'myGray.500'}
              onClick={() => {
                const text = chat.value
                  .map((value) => {
                    if ('text' in value) {
                      return value.text || '';
                    }
                    return '';
                  })
                  .join('');
                return copyData(text ?? '');
              }}
             data-testid="core-chat-helper-bot-components-aiitem-copy-icon-btn"/>
          </MyTooltip>
          <MyTooltip label={t('common:Delete')} data-testid="core-chat-helper-bot-components-aiitem-tooltip-2">
            <MyIconButton
              icon="delete"
              color={'myGray.500'}
              hoverColor={'red.600'}
              hoverBg={'red.50'}
              // onClick={() => copyData(text ?? '')}
             data-testid="core-chat-helper-bot-components-aiitem-delete-icon-btn"/>
          </MyTooltip>
        </Flex> */}
      </Flex>
    </Box>
  );
};

export default AIItem;
