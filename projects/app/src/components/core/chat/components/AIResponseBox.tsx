import Markdown from '@/components/Markdown';
import {
  Accordion,
  AccordionButton,
  AccordionIcon,
  AccordionItem,
  AccordionPanel,
  Box,
  Button,
  Flex,
  HStack
} from '@chakra-ui/react';
import type {
  AIChatItemValueItemType,
  StepTitleItemType,
  ToolModuleResponseItemType,
  SkillModuleResponseItemType
} from '@fastgpt/global/core/chat/type';
import React, { useCallback, useMemo } from 'react';
import MyIcon from '@fastgpt/web/components/common/Icon';
import type {
  InteractiveBasicType,
  PaymentPauseInteractive,
  UserInputInteractive,
  UserSelectInteractive
} from '@fastgpt/global/core/workflow/template/system/interactive/type';
import { isEqual } from 'lodash';
import { useTranslation } from 'next-i18next';
import { eventBus, EventNameEnum } from '@/web/common/utils/eventbus';
import { SelectOptionsComponent, FormInputComponent } from './Interactive/InteractiveComponents';
import { extractDeepestInteractive } from '@fastgpt/global/core/workflow/runtime/utils';
import { useContextSelector } from 'use-context-selector';
import {
  type OnOpenCiteModalProps,
  ChatItemContext
} from '@/web/core/chat/context/chatItemContext';
import { WorkflowRuntimeContext } from '../ChatContainer/context/workflowRuntimeContext';
import { useCreation } from 'ahooks';
import { removeDatasetCiteText } from '@fastgpt/global/core/ai/llm/utils';
import { useSafeTranslation } from '@fastgpt/web/hooks/useSafeTranslation';
import type { AgentPlanType } from '@fastgpt/global/core/ai/agent/type';
import { ChatRecordContext } from '@/web/core/chat/context/chatRecordContext';
import Icon from '@fastgpt/web/components/common/Icon';
import { ChatRoleEnum } from '@fastgpt/global/core/chat/constants';
import type { CiteSourceInfo } from '@/components/Markdown/A';
import { SANDBOX_GET_FILE_URL_TOOL_NAME } from '@fastgpt/global/core/ai/sandbox/constants';
import SandboxFilesPreview, { type SandboxFileItem } from './SandboxFilesPreview';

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

const reasoningAccordionButtonStyle = {
  w: 'auto',
  bg: 'transparent',
  borderRadius: '2px',
  p: 0,
  _hover: {
    bg: 'transparent'
  }
};

const RenderResoningContent = React.memo(function RenderResoningContent({
  content,
  isChatting,
  isLastResponseValue,
  isDisabled,
  durationSeconds,
  reasoningDuration,
  defaultExpanded = false
}: {
  content: string;
  isChatting: boolean;
  isLastResponseValue: boolean;
  isDisabled?: boolean;
  durationSeconds?: number;
  reasoningDuration?: number;
  defaultExpanded?: boolean;
}) {
  const { t } = useTranslation();
  // 段收到自身耗时后立即显示「已深度思考(用时 xxx 秒)」,即使整轮还在进行
  const showAnimation = isChatting && isLastResponseValue && reasoningDuration === undefined;
  const isDone = !showAnimation;
  const effectiveDuration = reasoningDuration ?? durationSeconds;

  return (
    <Accordion
      allowToggle
      defaultIndex={defaultExpanded && isLastResponseValue ? 0 : undefined}
      data-testid="core-chat-components-airesponse-box-accordion-1"
    >
      <AccordionItem
        borderTop={'none'}
        borderBottom={'none'}
        data-testid="core-chat-components-airesponse-box-accordion-item-1"
      >
        <AccordionButton
          {...reasoningAccordionButtonStyle}
          data-testid="core-chat-components-airesponse-box-accordion-btn-1"
        >
          <HStack spacing={2} data-testid="core-chat-components-airesponse-box-hstack-1">
            <MyIcon
              name={'core/chat/thinking'}
              w={'14px'}
              h={'14px'}
              flexShrink={0}
              data-testid="core-chat-components-airesponse-box-icon-1"
            />
            <Box
              fontSize={'xs'}
              color={'myGray.800' /* Gray modern/900 */}
              lineHeight={'18px'}
              fontWeight={500}
              data-testid="core-chat-components-airesponse-box-box-1"
            >
              {isDone
                ? effectiveDuration
                  ? t('chat:ai_reasoning_done', { seconds: Math.round(effectiveDuration) })
                  : t('chat:ai_reasoning_done_simple')
                : t('chat:ai_reasoning')}
            </Box>
            {showAnimation && (
              <MyIcon
                name={'common/loading'}
                w={'14px'}
                data-testid="core-chat-components-airesponse-box-icon-2"
              />
            )}
          </HStack>
          <AccordionIcon
            color={'myGray.550' /* HJ/color/light/general/surface/on-surface-low */}
            ml={1}
            opacity={0.8}
            data-testid="core-chat-components-airesponse-box-accordion-icon-1"
          />
        </AccordionButton>
        <AccordionPanel
          py={2}
          px={4}
          mt={2}
          ml={'6px'}
          bg={'white'}
          borderLeft={'2px solid'}
          borderColor={'myGray.200' /* Blue Gray/L30 */}
          color={'myWhite.800' /* Gray/D30 */}
          fontSize={'xs'}
          lineHeight={'20px'}
          data-testid="core-chat-components-airesponse-box-accordion-panel-1"
        >
          <Markdown
            source={content}
            showAnimation={showAnimation}
            citeStyle="index"
            isDisabled={isDisabled}
            data-testid="core-chat-components-airesponse-box-markdown-1"
          />
        </AccordionPanel>
      </AccordionItem>
    </Accordion>
  );
});
const RenderText = React.memo(function RenderText({
  showAnimation,
  hideCursor,
  text,
  chatItemDataId,
  onOpenCiteModal,
  hideCiteIcon,
  isDisabled,
  citeSourceMap
}: {
  showAnimation: boolean;
  hideCursor?: boolean;
  text: string;
  chatItemDataId: string;
  onOpenCiteModal?: (e?: OnOpenCiteModalProps) => void;
  hideCiteIcon?: boolean;
  isDisabled?: boolean;
  citeSourceMap?: Map<string, CiteSourceInfo>;
}) {
  const appId = useContextSelector(WorkflowRuntimeContext, (v) => v.appId);
  const chatId = useContextSelector(WorkflowRuntimeContext, (v) => v.chatId);
  const outLinkAuthData = useContextSelector(WorkflowRuntimeContext, (v) => v.outLinkAuthData);
  const isShowCite = useContextSelector(ChatItemContext, (v) => v.isShowCite);
  const chatType = useContextSelector(ChatItemContext, (v) => v.chatType);
  const isShowFullText = useContextSelector(ChatItemContext, (v) => v.isShowFullText);

  const source = useMemo(() => {
    if (!text) return '';

    if (isShowCite) {
      return text;
    }
    return removeDatasetCiteText(text, isShowCite);
  }, [text, isShowCite]);

  const chatAuthData = useCreation(() => {
    return { appId, chatId, chatItemDataId, ...outLinkAuthData };
  }, [appId, chatId, chatItemDataId, outLinkAuthData]);

  return (
    <Markdown
      source={source}
      citeStyle="index"
      showAnimation={showAnimation}
      hideCursor={hideCursor}
      chatAuthData={chatAuthData}
      onOpenCiteModal={onOpenCiteModal}
      hideCiteIcon={hideCiteIcon}
      isDisabled={isDisabled}
      citeSourceMap={citeSourceMap}
      chatType={chatType}
      isShowFullText={isShowFullText}
      data-testid="core-chat-components-airesponse-box-markdown-2"
    />
  );
});

const RenderTool = React.memo(
  function RenderTool({
    showAnimation,
    tool
  }: {
    showAnimation: boolean;
    tool: ToolModuleResponseItemType;
  }) {
    const { t } = useSafeTranslation();
    const formatJson = useCallback((string: string) => {
      try {
        return JSON.stringify(JSON.parse(string), null, 2);
      } catch (error) {
        return string;
      }
    }, []);
    const params = useMemo(() => formatJson(tool.params), [formatJson, tool.params]);
    const response = useMemo(() => formatJson(tool.response || ''), [formatJson, tool.response]);
    const sandboxFiles = useMemo<SandboxFileItem[] | null>(() => {
      if (tool.functionName !== SANDBOX_GET_FILE_URL_TOOL_NAME || !tool.response) return null;
      try {
        const parsed = JSON.parse(tool.response);
        if (
          Array.isArray(parsed) &&
          parsed.length > 0 &&
          parsed.every(
            (f) => f && typeof f.fileUrl === 'string' && typeof f.filename === 'string' && f.fileUrl
          )
        ) {
          return parsed as SandboxFileItem[];
        }
      } catch (error) {
        console.warn('Failed to parse sandbox file response', error);
      }
      return null;
    }, [tool.functionName, tool.response]);

    return (
      <Accordion allowToggle data-testid="core-chat-components-airesponse-box-accordion-2">
        <AccordionItem
          borderTop={'none'}
          borderBottom={'none'}
          data-testid="core-chat-components-airesponse-box-accordion-item-2"
        >
          <AccordionButton
            {...reasoningAccordionButtonStyle}
            data-testid="core-chat-components-airesponse-box-accordion-btn-2"
          >
            <HStack spacing={2} data-testid="core-chat-components-airesponse-box-hstack-2">
              <MyIcon
                name={'core/chat/toolCall'}
                w={'16px'}
                h={'16px'}
                flexShrink={0}
                data-testid="core-chat-components-airesponse-box-icon-3"
              />
              <Box
                fontSize={'xs'}
                color={'myGray.800'}
                lineHeight={'18px'}
                fontWeight={500}
                data-testid="core-chat-components-airesponse-box-box-2"
              >
                {t(tool.toolName)}
              </Box>
              {showAnimation && tool.response === undefined && (
                <MyIcon
                  name={'common/loading'}
                  w={'14px'}
                  data-testid="core-chat-components-airesponse-box-icon-4"
                />
              )}
            </HStack>
            <AccordionIcon
              color={'myGray.550'}
              ml={1}
              opacity={0.8}
              data-testid="core-chat-components-airesponse-box-accordion-icon-2"
            />
          </AccordionButton>
          <AccordionPanel
            py={2}
            px={4}
            mt={2}
            ml={'7px'}
            bg={'white'}
            borderLeft={'2px solid'}
            borderColor={'myGray.200'}
            maxH={'500px'}
            overflowY={'auto'}
            data-testid="core-chat-components-airesponse-box-accordion-panel-2"
          >
            {params && params !== '{}' && (
              <Box mb={3} data-testid="core-chat-components-airesponse-box-box-3">
                <Markdown
                  source={`~~~json#Input
${params}`}
                  data-testid="core-chat-components-airesponse-box-markdown-3"
                />
              </Box>
            )}
            {sandboxFiles ? (
              <SandboxFilesPreview
                files={sandboxFiles}
                data-testid="core-chat-components-airesponse-box-sandboxfilespreview-box-"
              />
            ) : (
              response && (
                <Markdown
                  source={`~~~json#Response
${response}`}
                  data-testid="core-chat-components-airesponse-box-markdown-4"
                />
              )
            )}
          </AccordionPanel>
        </AccordionItem>
      </Accordion>
    );
  },
  (prevProps, nextProps) => isEqual(prevProps, nextProps)
);

const RenderSkill = React.memo(
  function RenderSkill({
    showAnimation: _showAnimation,
    skill
  }: {
    showAnimation: boolean;
    skill: SkillModuleResponseItemType;
  }) {
    const { t } = useSafeTranslation();
    const isLoading = skill.status === 'loading';

    return (
      <Accordion allowToggle data-testid="core-chat-components-airesponse-box-accordion-3">
        <AccordionItem
          borderTop={'none'}
          borderBottom={'none'}
          data-testid="core-chat-components-airesponse-box-accordion-item-3"
        >
          <AccordionButton
            {...accordionButtonStyle}
            data-testid="core-chat-components-airesponse-box-accordion-btn-3"
          >
            {isLoading ? (
              <MyIcon
                name={'common/loading'}
                w={'14px'}
                h={'14px'}
                flexShrink={0}
                data-testid="core-chat-components-airesponse-box-icon-5"
              />
            ) : (
              <MyIcon
                name={'common/check'}
                w={'14px'}
                h={'14px'}
                flexShrink={0}
                color={'green.500'}
                data-testid="core-chat-components-airesponse-box-icon-6"
              />
            )}
            <Box
              mx={2}
              fontSize={'sm'}
              color={'myGray.900'}
              data-testid="core-chat-components-airesponse-box-box-4"
            >
              {t('chat:skill_completed', { skillName: skill.skillName })}
            </Box>
            {!isLoading && (
              <AccordionIcon
                color={'myGray.600'}
                ml={5}
                data-testid="core-chat-components-airesponse-box-accordion-icon-3"
              />
            )}
          </AccordionButton>
          {!isLoading && (
            <AccordionPanel
              py={0}
              px={0}
              mt={3}
              borderRadius={'md'}
              overflow={'hidden'}
              maxH={'500px'}
              overflowY={'auto'}
              data-testid="core-chat-components-airesponse-box-accordion-panel-3"
            >
              {skill.description && (
                <Box
                  mb={3}
                  fontSize={'xs'}
                  color={'myGray.500'}
                  px={3}
                  data-testid="core-chat-components-airesponse-box-box-5"
                >
                  {skill.description}
                </Box>
              )}
              {skill.content && (
                <Box mb={2} px={3} data-testid="core-chat-components-airesponse-box-box-6">
                  <Markdown
                    source={skill.content}
                    data-testid="core-chat-components-airesponse-box-markdown-5"
                  />
                </Box>
              )}
            </AccordionPanel>
          )}
        </AccordionItem>
      </Accordion>
    );
  },
  (prevProps, nextProps) => isEqual(prevProps, nextProps)
);

const onSendPrompt = (text: string) =>
  eventBus.emit(EventNameEnum.sendQuestion, {
    text,
    focus: true
  });
const RenderUserSelectInteractive = React.memo(function RenderInteractive({
  interactive
}: {
  interactive: UserSelectInteractive;
}) {
  return (
    <SelectOptionsComponent
      interactiveParams={interactive.params}
      onSelect={(value) => {
        onSendPrompt(value);
      }}
      data-testid="core-chat-components-airesponse-box-selectoptionscomponent-s"
    />
  );
});
const RenderUserFormInteractive = React.memo(function RenderFormInput({
  interactive,
  chatItemDataId,
  isLastChild
}: {
  interactive: UserInputInteractive;
  chatItemDataId: string;
  isLastChild: boolean;
}) {
  const { t } = useTranslation();

  const defaultValues = useMemo(() => {
    return interactive.params.inputForm?.reduce((acc: Record<string, any>, item, index) => {
      // 使用 ?? 运算符，只有 undefined 或 null 时才使用 defaultValue
      acc[item.key] = item.value ?? item.defaultValue;
      return acc;
    }, {});
  }, [interactive]);

  const handleFormSubmit = useCallback(
    (data: Record<string, any>) => {
      const finalData: Record<string, any> = {};
      interactive.params.inputForm?.forEach((item) => {
        if (item.key in data) {
          finalData[item.key] = data[item.key];
        }
      });

      onSendPrompt(JSON.stringify(finalData));
    },
    [interactive.params.inputForm]
  );

  return (
    <Flex
      flexDirection={'column'}
      gap={2}
      minW={'250px'}
      data-testid="core-chat-components-airesponse-box-flex-1"
    >
      <FormInputComponent
        interactiveParams={{
          ...interactive.params,
          // 如果不是最后一条消息，此时不能再提交了。
          submitted: interactive.params.submitted || !isLastChild
        }}
        defaultValues={defaultValues}
        SubmitButton={({ onSubmit, isFileUploading }) => (
          <Button
            onClick={() => onSubmit(handleFormSubmit)()}
            isDisabled={isFileUploading}
            isLoading={isFileUploading}
            data-testid="core-chat-components-airesponse-box-btn-1"
          >
            {t('common:Submit')}
          </Button>
        )}
      />
    </Flex>
  );
});
const RenderPaymentPauseInteractive = React.memo(function RenderPaymentPauseInteractive({
  interactive
}: {
  interactive: InteractiveBasicType & PaymentPauseInteractive;
}) {
  const { t } = useTranslation();

  return interactive.params.continue ? (
    <Box data-testid="core-chat-components-airesponse-box-box-7">
      {t('chat:task_has_continued')}
    </Box>
  ) : (
    <>
      <Box color={'myGray.500'} data-testid="core-chat-components-airesponse-box-box-8">
        {t(interactive.params.description)}
      </Box>
      <Button
        maxW={'250px'}
        onClick={() => {
          onSendPrompt('Continue');
        }}
        data-testid="core-chat-components-airesponse-box-btn-2"
      >
        {t('chat:continue_run')}
      </Button>
    </>
  );
});
const RenderPlan = React.memo(function RenderPlan({ plan }: { plan: AgentPlanType }) {
  const { t } = useTranslation();

  return (
    <Box
      border={'base'}
      bg={'white'}
      overflow={'hidden'}
      borderRadius={'md'}
      w={'full'}
      data-testid="core-chat-components-airesponse-box-box-9"
    >
      <Flex
        alignItems={'center'}
        px={4}
        py={3}
        bg={'myGray.50'}
        borderBottom={'base'}
        data-testid="core-chat-components-airesponse-box-flex-2"
      >
        <MyIcon
          name={'common/list'}
          w={'1rem'}
          mr={2}
          color={'myGray.600'}
          data-testid="core-chat-components-airesponse-box-icon-7"
        />
        <Box
          fontWeight={'bold'}
          fontSize={'sm'}
          flex={1}
          data-testid="core-chat-components-airesponse-box-box-10"
        >
          {plan.task || '-'}
        </Box>
      </Flex>
      <Box px={4} py={4} data-testid="core-chat-components-airesponse-box-box-11">
        <Flex direction="column" gap={0} data-testid="core-chat-components-airesponse-box-flex-3">
          {plan.steps.map((step, index) => (
            <Flex
              key={step.id}
              gap={3}
              position="relative"
              data-testid="core-chat-components-airesponse-box-flex-4"
            >
              {/* Left side: dot and line */}
              <Flex
                direction="column"
                alignItems="center"
                position="relative"
                data-testid="core-chat-components-airesponse-box-flex-5"
              >
                {/* Dot */}
                <Box
                  w="10px"
                  h="10px"
                  borderRadius="full"
                  border="2px solid"
                  borderColor="primary.600"
                  flexShrink={0}
                  mt={1.5}
                  data-testid="core-chat-components-airesponse-box-box-12"
                />
                {/* Connecting line */}
                {index < plan.steps.length - 1 && (
                  <Box
                    w="1.5px"
                    h="100%"
                    bg="myGray.250"
                    mb={-1}
                    flexGrow={1}
                    minH="20px"
                    data-testid="core-chat-components-airesponse-box-box-13"
                  />
                )}
              </Flex>

              {/* Right side: content */}
              <Box
                flex={1}
                pb={index < plan.steps.length - 1 ? 3 : 0}
                data-testid="core-chat-components-airesponse-box-box-14"
              >
                <Box
                  fontSize="sm"
                  fontWeight="medium"
                  color="myGray.900"
                  data-testid="core-chat-components-airesponse-box-box-15"
                >
                  {step.title}
                </Box>
                {step.description && (
                  <Box
                    fontSize="xs"
                    mt={1}
                    color="myGray.500"
                    data-testid="core-chat-components-airesponse-box-box-16"
                  >
                    {step.description}
                  </Box>
                )}
              </Box>
            </Flex>
          ))}
        </Flex>
      </Box>
    </Box>
  );
});
const RenderStepTitle = React.memo(function RenderStepTitle({
  chatItemDataId,
  step
}: {
  chatItemDataId: string;
  step: StepTitleItemType;
}) {
  const setChatRecords = useContextSelector(ChatRecordContext, (v) => v.setChatRecords);
  const folded = step.folded ?? true;

  return (
    <HStack
      pt={2}
      pb={folded ? 0 : 2}
      fontSize={'lg'}
      userSelect={'none'}
      cursor={'pointer'}
      onClick={() => {
        setChatRecords((prev) => {
          return prev.map((item) => {
            if (item.dataId === chatItemDataId && item.obj === ChatRoleEnum.AI) {
              return {
                ...item,
                value: item.value.map((value) => {
                  if (value.stepTitle?.stepId === step.stepId) {
                    return {
                      ...value,
                      stepTitle: {
                        ...value.stepTitle,
                        folded: !folded
                      }
                    };
                  }
                  return value;
                })
              };
            }
            return item;
          });
        });
      }}
      data-testid="core-chat-components-airesponse-box-hstack-3"
    >
      <Box
        w={'10px'}
        h={'10px'}
        borderRadius={'full'}
        border={'2px solid'}
        borderColor={'primary.600'}
        data-testid="core-chat-components-airesponse-box-box-17"
      ></Box>
      <Box fontWeight={'bold'} data-testid="core-chat-components-airesponse-box-box-18">
        {step.title}
      </Box>
      <Icon
        name={'common/leftArrowLight'}
        w={'1rem'}
        h={'1rem'}
        transition={'transform 0.2s ease-in-out'}
        transform={folded ? 'rotate(90deg)' : 'rotate(-90deg)'}
        data-testid="core-chat-components-airesponse-box-icon-8"
      />
    </HStack>
  );
});

const AIResponseBox = ({
  chatItemDataId,
  value,
  isLastResponseValue,
  isLastChild,
  isChatting,
  onOpenCiteModal,
  hideCiteIcon,
  hideCursor,
  durationSeconds,
  citeSourceMap,
  reasoningDefaultExpanded
}: {
  chatItemDataId: string;
  value: AIChatItemValueItemType;
  isLastResponseValue: boolean;
  isLastChild: boolean;
  isChatting: boolean;
  onOpenCiteModal?: (e?: OnOpenCiteModalProps) => void;
  hideCiteIcon?: boolean;
  hideCursor?: boolean;
  durationSeconds?: number;
  citeSourceMap?: Map<string, CiteSourceInfo>;
  reasoningDefaultExpanded?: boolean;
}) => {
  const showRunningStatus = useContextSelector(ChatItemContext, (v) => v.showRunningStatus);
  const showSkillReferences = useContextSelector(ChatItemContext, (v) => v.showSkillReferences);
  const tools = value.tool ? [value.tool] : value.tools;
  const disableStreamingInteraction = isChatting && isLastChild;
  const skills = value.skills;

  if ('text' in value && value.text) {
    return (
      <RenderText
        chatItemDataId={chatItemDataId}
        showAnimation={isChatting && isLastResponseValue}
        hideCursor={hideCursor}
        text={value.text.content}
        onOpenCiteModal={onOpenCiteModal}
        hideCiteIcon={hideCiteIcon}
        isDisabled={disableStreamingInteraction}
        citeSourceMap={citeSourceMap}
        data-testid="core-chat-components-airesponse-box-rendertext-el-1"
      />
    );
  }
  if ('reasoning' in value && value.reasoning) {
    return (
      <RenderResoningContent
        isChatting={isChatting}
        isLastResponseValue={isLastResponseValue}
        content={value.reasoning.content}
        isDisabled={disableStreamingInteraction}
        durationSeconds={durationSeconds}
        reasoningDuration={value.reasoning.duration}
        defaultExpanded={reasoningDefaultExpanded}
        data-testid="core-chat-components-airesponse-box-renderresoningcontent-el"
      />
    );
  }
  if (tools && showRunningStatus) {
    return tools.map((tool) => (
      <Box key={tool.id} data-testid="core-chat-components-airesponse-box-box-19">
        <RenderTool
          showAnimation={isChatting}
          tool={tool}
          data-testid="core-chat-components-airesponse-box-rendertool-el-1"
        />
      </Box>
    ));
  }
  if (skills && showSkillReferences && showRunningStatus) {
    return skills.map((skill) => (
      <Box key={skill.id} data-testid="core-chat-components-airesponse-box-box-20">
        <RenderSkill
          showAnimation={isChatting}
          skill={skill}
          data-testid="core-chat-components-airesponse-box-renderskill-el-1"
        />
      </Box>
    ));
  }
  if ('interactive' in value && value.interactive) {
    const interactive = extractDeepestInteractive(value.interactive);
    if (interactive.type === 'userSelect' || interactive.type === 'agentPlanAskUserSelect') {
      return (
        <RenderUserSelectInteractive
          interactive={interactive}
          data-testid="core-chat-components-airesponse-box-renderuserselectinteract"
        />
      );
    }
    if (interactive.type === 'userInput' || interactive.type === 'agentPlanAskUserForm') {
      return (
        <RenderUserFormInteractive
          interactive={interactive}
          chatItemDataId={chatItemDataId}
          isLastChild={isLastChild}
          data-testid="core-chat-components-airesponse-box-renderuserforminteractiv"
        />
      );
    }
    if (interactive.type === 'agentPlanCheck') {
      return null;
    }
    if (interactive.type === 'agentPlanAskQuery') {
      return (
        <Box data-testid="core-chat-components-airesponse-box-box-21">
          {interactive.params.content}
        </Box>
      );
    }
    if (interactive.type === 'paymentPause') {
      return (
        <RenderPaymentPauseInteractive
          interactive={interactive}
          data-testid="core-chat-components-airesponse-box-renderpaymentpauseintera"
        />
      );
    }
  }
  if ('plan' in value && value.plan) {
    return (
      <RenderPlan
        plan={value.plan}
        data-testid="core-chat-components-airesponse-box-renderplan-el-1"
      />
    );
  }
  if ('stepTitle' in value && value.stepTitle) {
    return (
      <RenderStepTitle
        chatItemDataId={chatItemDataId}
        step={value.stepTitle}
        data-testid="core-chat-components-airesponse-box-rendersteptitle-title-1"
      />
    );
  }

  return null;
};
export default React.memo(AIResponseBox);
