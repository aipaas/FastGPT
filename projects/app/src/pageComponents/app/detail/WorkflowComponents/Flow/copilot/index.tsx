import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Badge, Box, Flex, IconButton, Spinner, Textarea } from '@chakra-ui/react';
import { keyframes } from '@emotion/react';
import { useContextSelector } from 'use-context-selector';
import MyIcon from '@fastgpt/web/components/common/Icon';
import AIModelSelector from '@/components/Select/AIModelSelector';
import Markdown from '@/components/Markdown';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import { onWorkflowCopilot, type CopilotToolCallEvent } from '@/web/common/api/fetch';
import { WorkflowBufferDataContext } from '../../context/workflowInitContext';
import { WorkflowActionsContext } from '../../context/workflowActionsContext';
import { moduleTemplatesFlat } from '@fastgpt/global/core/workflow/template/constants';
import { nodeTemplate2FlowNode } from '@/web/core/workflow/utils';
import {
  EDGE_TYPE,
  FlowNodeInputTypeEnum,
  FlowNodeOutputTypeEnum
} from '@fastgpt/global/core/workflow/node/constant';
import { NodeInputKeyEnum, WorkflowIOValueTypeEnum } from '@fastgpt/global/core/workflow/constants';
import type { ContextExtractAgentItemType } from '@fastgpt/global/core/workflow/template/system/contextExtract/type';
import type { FlowNodeOutputItemType } from '@fastgpt/global/core/workflow/type/io.d';
import { LoopStartNode } from '@fastgpt/global/core/workflow/template/system/loop/loopStart';
import { LoopEndNode } from '@fastgpt/global/core/workflow/template/system/loop/loopEnd';
import { useTranslation, type TFunction } from 'next-i18next';
import { useToast } from '@fastgpt/web/hooks/useToast';
import { getNanoid } from '@fastgpt/global/common/string/tools';
import type { Node } from 'reactflow';
import { useReactFlow } from 'reactflow';
import type { FlowNodeItemType } from '@fastgpt/global/core/workflow/type/node';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { useMemoizedFn } from 'ahooks';
import { useWorkflowAutoLayout } from '../hooks/useWorkflowAutoLayout';
import { AppContext } from '@/pageComponents/app/detail/context';
import type { AppChatConfigType } from '@fastgpt/global/core/app/type';

// ─── Types ────────────────────────────────────────────────────────────────────

type TextMessage = { kind: 'text'; id: string; role: 'user' | 'assistant'; content: string };
type ToolCallMessage = {
  kind: 'tool';
  id: string;
  functionName: string;
  params: string;
  status: 'calling' | 'done' | 'error';
  result?: string;
};
type MessageItem = TextMessage | ToolCallMessage;

// ─── Local Tracker (可变快照，解决 React 批处理问题) ──────────────────────────

type TrackerNodeOutput = { id: string; key: string; label?: string; valueType?: string };
type TrackerNodeInput = {
  key: string;
  label?: string;
  value: any;
  valueType?: string;
  renderType?: string;
  required?: boolean;
};
type TrackerNode = {
  nodeId: string;
  flowNodeType: string;
  name: string;
  inputs: TrackerNodeInput[];
  outputs: TrackerNodeOutput[];
  parentNodeId?: string;
  configuredInputKeys: Set<string>;
  /** 是否支持错误捕获（undefined = 不支持，false = 支持但未开启，true = 已开启） */
  catchError?: boolean;
};
type TrackerEdge = {
  source: string;
  target: string;
  sourceHandleKey: string;
  targetHandleKey: string;
};
type LocalTracker = {
  nodes: TrackerNode[];
  edges: TrackerEdge[];
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

const TOOL_LABELS: Record<string, string> = {
  get_workflow: '获取工作流',
  add_node: '添加节点',
  delete_node: '删除节点',
  add_classifyQuestion_branch: '添加分类分支',
  delete_classifyQuestion_branch: '删除分类分支',
  add_ifElseNode_branch: '添加判断分支',
  delete_ifElseNode_branch: '删除判断分支',
  add_edge: '连接节点',
  delete_edge: '删除连线',
  validate_workflow: '验证工作流连线',
  get_node_config_schema: '获取节点配置',
  update_node_inputs: '更新节点参数',
  ask_user_input: '等待用户配置',
  get_available_references: '获取可引用变量',
  get_node_detail: '查看节点详情',
  update_system_config: '配置系统参数',
  set_node_catch_error: '开启错误捕获'
};

function safeParseJson(str: string): Record<string, any> | null {
  try {
    return JSON.parse(str);
  } catch {
    return null;
  }
}

/** sourceHandleKey → actual ReactFlow sourceHandle string */
function resolveSourceHandle(sourceNodeId: string, sourceHandleKey: string): string {
  // "catch" 是特殊关键字，对应错误捕获的 source_catch handle
  if (sourceHandleKey === 'catch') {
    return `${sourceNodeId}-source_catch-right`;
  }
  return `${sourceNodeId}-source-${sourceHandleKey}`;
}

function renderToolParams(
  functionName: string,
  params: string,
  getNodes: () => Node<FlowNodeItemType>[]
): React.ReactNode {
  const p = safeParseJson(params);
  if (!p)
    return (
      <Box fontSize="xs" fontFamily="mono" color="myGray.500">
        {params}
      </Box>
    );

  const getNodeName = (nodeId: string) => {
    const node = getNodes().find((n) => n.id === nodeId);
    return node?.data?.name || nodeId;
  };

  const row = (label: string, val: any) => (
    <Box fontSize="xs" fontFamily="mono" color="myGray.600" key={label}>
      <Box as="span" color="myGray.400">
        {label}:{' '}
      </Box>
      {String(val ?? '')}
    </Box>
  );

  switch (functionName) {
    case 'add_node':
      return (
        <>
          {row('type', p.node_type)}
          {row('name', p.node_name)}
        </>
      );
    case 'delete_node':
      return row('node', getNodeName(p.node_id));
    case 'add_classifyQuestion_branch':
      return (
        <>
          {row('node', getNodeName(p.node_id))}
          {row('value', p.value)}
        </>
      );
    case 'delete_classifyQuestion_branch':
      return (
        <>
          {row('node', getNodeName(p.node_id))}
          {row('key', p.key)}
        </>
      );
    case 'add_ifElseNode_branch':
      return row('node', getNodeName(p.node_id));
    case 'delete_ifElseNode_branch':
      return (
        <>
          {row('node', getNodeName(p.node_id))}
          {row('index', p.index)}
        </>
      );
    case 'add_edge':
    case 'delete_edge':
      return (
        <>
          {row('from', getNodeName(p.sourceNodeId))}
          {row('to', getNodeName(p.targetNodeId))}
          {row('handle', p.source_handle_key ?? 'right')}
        </>
      );
    case 'get_node_config_schema':
      return row('type', p.node_type);
    case 'get_available_references':
    case 'get_node_detail':
      return row('node', getNodeName(p.node_id));
    case 'update_node_inputs':
      return (
        <>
          {row('node', getNodeName(p.node_id))}
          {((p.inputs as Array<{ key: string; value: any }>) ?? []).map((u) =>
            row(u.key, JSON.stringify(u.value))
          )}
        </>
      );
    case 'ask_user_input': {
      const items =
        (safeParseJson(params)?.items as Array<{ node_name: string; description: string }>) ?? [];
      return (
        <>
          {items.map((item, i) => (
            <Box key={i} fontSize="xs" fontFamily="mono" color="myGray.600">
              <Box as="span" color="myGray.400">
                {item.node_name}:{' '}
              </Box>
              {item.description}
            </Box>
          ))}
        </>
      );
    }
    default:
      return null;
  }
}

// ─── Tool execution ───────────────────────────────────────────────────────────

// 完全隐藏的系统节点（不出现在 get_workflow / get_node_detail 中）
const SYSTEM_NODES = new Set(['pluginConfig', 'userGuide']);
// systemConfig 需要在 get_workflow 中显示，但不参与连线验证、不参与引用计算

// Render types that require user UI selection (can't be filled by model)
const REQUIRES_USER_SELECT = new Set([
  FlowNodeInputTypeEnum.selectDataset,
  FlowNodeInputTypeEnum.selectApp,
  'selectDatasetParamsModal'
]);

// Render types the model can set via update_node_inputs
const AUTO_CONFIGURABLE = new Set([
  FlowNodeInputTypeEnum.input,
  FlowNodeInputTypeEnum.textarea,
  FlowNodeInputTypeEnum.numberInput,
  FlowNodeInputTypeEnum.switch,
  FlowNodeInputTypeEnum.select,
  FlowNodeInputTypeEnum.multipleSelect,
  FlowNodeInputTypeEnum.settingLLMModel,
  FlowNodeInputTypeEnum.JSONEditor,
  FlowNodeInputTypeEnum.settingDatasetQuotePrompt
]);

const SKIP_INPUT_KEYS = new Set(['userChatInput', 'history', 'switch']);

function getNodeConfigSchema(nodeType: string, t: TFunction) {
  const template = moduleTemplatesFlat.find((tmpl) => tmpl.flowNodeType === nodeType);
  if (!template) return null;

  const autoConfigurable: Array<{
    key: string;
    description: string;
    defaultValue: any;
    required: boolean;
    supportsReference?: true;
    needsReferences?: true;
  }> = [];
  const requiresUserSelect: Array<{ key: string; description: string }> = [];
  const referenceInputs: Array<{ key: string; description: string; valueType?: string }> = [];
  let hasDynamicOutputs = false;

  for (const inp of template.inputs) {
    const renderType = inp.renderTypeList?.[0];
    if (!renderType) continue;

    if (inp.key === 'ifElseList') {
      autoConfigurable.push({
        key: inp.key,
        description:
          'IMPORTANT: call get_available_references(node_id) FIRST to get the referenceValue for each variable. ' +
          'Then set this field with the full branch array. ' +
          'Each branch: { condition: "AND"|"OR", list: [condition_item, ...] }. ' +
          'condition_item: { variable: <referenceValue>, condition: <operator>, value: <string or referenceValue>, valueType: "input"|"reference" }. ' +
          'Operators: equalTo, notEqual, isEmpty, isNotEmpty, include, notInclude, startWith, endWith, greaterThan, greaterThanOrEqualTo, lessThan, lessThanOrEqualTo, reg. ' +
          'isEmpty/isNotEmpty: omit value field. valueType="input": value is a string. valueType="reference": value is a referenceValue array. ' +
          'Full example: [{"condition":"AND","list":[{"variable":["abc","memberLevel"],"condition":"equalTo","value":"VIP","valueType":"input"}]}]',
        defaultValue: null,
        required: false,
        needsReferences: true
      });
      continue;
    }

    if (renderType === FlowNodeInputTypeEnum.hidden) continue;
    if (renderType === FlowNodeInputTypeEnum.addInputParam) continue;
    if (renderType === FlowNodeInputTypeEnum.fileSelect) continue;

    if (renderType === FlowNodeInputTypeEnum.custom) {
      if (inp.key === 'extractKeys' || inp.key === 'userInputForms') {
        hasDynamicOutputs = true;
      }
      continue;
    }

    const description = t(String(inp.description ?? ''));
    const supportsReference = (inp.renderTypeList ?? []).includes(FlowNodeInputTypeEnum.reference);

    if (renderType === FlowNodeInputTypeEnum.reference) {
      if (inp.key !== 'switch') {
        referenceInputs.push({ key: inp.key, description, valueType: inp.valueType });
      }
      continue;
    }

    if (SKIP_INPUT_KEYS.has(inp.key)) continue;

    if (REQUIRES_USER_SELECT.has(renderType as FlowNodeInputTypeEnum)) {
      requiresUserSelect.push({ key: inp.key, description });
    } else if (AUTO_CONFIGURABLE.has(renderType as FlowNodeInputTypeEnum)) {
      autoConfigurable.push({
        key: inp.key,
        description,
        defaultValue: inp.value,
        required: inp.required ?? false,
        ...(supportsReference ? { supportsReference: true as const } : {})
      });
      if (supportsReference && inp.key !== 'switch') {
        referenceInputs.push({ key: inp.key, description, valueType: inp.valueType });
      }
    }
  }

  const outputs: Array<{
    id: string;
    key: string;
    label: string;
    valueType: string;
    description?: string;
  }> = [];
  for (const out of template.outputs) {
    if (out.type === FlowNodeOutputTypeEnum.hidden) continue;
    if (out.type === FlowNodeOutputTypeEnum.source) continue;
    if (out.key === 'addOutputParam') continue;
    outputs.push({
      id: String(out.id ?? out.key),
      key: out.key,
      label: t(String(out.label ?? '')),
      valueType: String(out.valueType ?? 'any'),
      ...(out.description ? { description: t(String(out.description)) } : {})
    });
  }

  return {
    autoConfigurable,
    requiresUserSelect,
    referenceInputs,
    outputs,
    ...(hasDynamicOutputs
      ? {
          hasDynamicOutputs: true,
          dynamicOutputsNote:
            '此节点的提取字段输出是动态的。调用 update_node_inputs 设置 extractKeys/userInputForms 后，前端会自动创建对应的输出变量（outputId = 字段 key）。之后在下游节点调用 get_available_references 即可获取这些输出 id，无需额外确认步骤。'
        }
      : {})
  };
}

/**
 * 从 LLM 消息历史中查找最后一次 validate_workflow 的结果。
 * 返回解析后的结果对象（含 valid/issues），如果找不到则返回 null。
 */
function findLastValidationResult(
  messages: Array<Record<string, unknown>>
): { valid: boolean; issues: string[] } | null {
  // 从后往前遍历，找到最后一个 validate_workflow 的 tool result
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg.role !== 'tool') continue;

    // 找到对应的 assistant tool_calls，确认是 validate_workflow
    const toolCallId = msg.tool_call_id as string;
    for (let j = i - 1; j >= 0; j--) {
      const am = messages[j];
      if (am.role !== 'assistant' || !Array.isArray(am.tool_calls)) continue;
      const tc = (am.tool_calls as Array<{ id: string; function: { name: string } }>).find(
        (c) => c.id === toolCallId
      );
      if (tc?.function?.name === 'validate_workflow') {
        try {
          return JSON.parse(msg.content as string);
        } catch {
          return null;
        }
      }
      break; // 找到了对应的 assistant 消息，无论是否匹配都停止向前查找
    }
  }
  return null;
}

// Thinking animation — bouncing dots
const thinkingBounce = keyframes`
  0%, 80%, 100% { transform: translateY(0); opacity: 0.4; }
  40%           { transform: translateY(-5px); opacity: 1; }
`;

const ThinkingDots = () => (
  <Flex alignItems="center" gap={1}>
    <Box fontSize="xs" color="myGray.500" mr={1}>
      思考中
    </Box>
    {[0, 0.15, 0.3].map((delay, i) => (
      <Box
        key={i}
        w="5px"
        h="5px"
        borderRadius="full"
        bg="myGray.400"
        animation={`${thinkingBounce} 1.2s ${delay}s ease-in-out infinite`}
      />
    ))}
  </Flex>
);

type PendingConfigItem = { nodeId: string; nodeName: string; description: string };

type ExecuteToolCtx = {
  functionName: string;
  params: string;
  tracker: LocalTracker;
  setNodes: (fn: (prev: Node<FlowNodeItemType>[]) => Node<FlowNodeItemType>[]) => void;
  setEdges: (fn: (prev: any[]) => any[]) => void;
  getNodes: () => Node<FlowNodeItemType>[];
  workflowStartNodeId: string | undefined;
  getAndAdvanceNodePos: () => { x: number; y: number };
  t: TFunction;
  toast: ReturnType<typeof import('@fastgpt/web/hooks/useToast').useToast>['toast'];
  onAddPendingConfig: (item: PendingConfigItem) => void;
  onRemovePendingConfig: (nodeId: string) => void;
  /** 读取当前 chatConfig（用于 get_node_detail systemConfig） */
  getChatConfig: () => AppChatConfigType;
  /** 更新 chatConfig（用于 update_system_config） */
  setChatConfig: (updater: (prev: AppChatConfigType) => AppChatConfigType) => void;
  /** 修改节点属性（用于 set_node_catch_error） */
  onChangeNode: (params: any) => void;
};

function executeTool(ctx: ExecuteToolCtx): string {
  const {
    functionName,
    params,
    tracker,
    setNodes,
    setEdges,
    getNodes,
    workflowStartNodeId,
    getAndAdvanceNodePos,
    t,
    onAddPendingConfig,
    onRemovePendingConfig,
    getChatConfig,
    setChatConfig,
    onChangeNode
  } = ctx;
  const p = safeParseJson(params);

  switch (functionName) {
    // ── get_workflow — return full state from tracker ──────────────────────
    case 'get_workflow': {
      const nodes = tracker.nodes
        .filter((n) => !SYSTEM_NODES.has(n.flowNodeType))
        .map((n) => ({
          nodeId: n.nodeId,
          flowNodeType: n.flowNodeType,
          name: n.name,
          outputs: n.outputs,
          ...(n.flowNodeType === 'systemConfig' ? { isSystemConfig: true } : {}),
          // catchError: undefined=不支持, false=支持未开启, true=已开启
          ...(n.catchError !== undefined ? { catchError: n.catchError } : {})
        }));
      const edgesSummary = tracker.edges.map((e) => ({
        source: e.source,
        target: e.target,
        sourceHandleKey: e.sourceHandleKey
      }));
      return JSON.stringify({
        nodes,
        edges: edgesSummary,
        totalNodes: nodes.length,
        totalEdges: edgesSummary.length
      });
    }

    // ── validate_workflow — 基于 tracker 验证（同步，无 React flush 问题）────
    case 'validate_workflow': {
      const issues: string[] = [];
      const SKIP_TYPES = new Set(['systemConfig', 'pluginConfig', 'userGuide']);

      // 1. BFS 连通性检查
      const startNode = tracker.nodes.find((n) => n.flowNodeType === 'workflowStart');
      if (!startNode) {
        return JSON.stringify({ valid: false, issues: ['Missing workflowStart node'] });
      }
      const reachable = new Set<string>();
      const queue = [startNode.nodeId];
      while (queue.length > 0) {
        const cur = queue.shift()!;
        if (reachable.has(cur)) continue;
        reachable.add(cur);
        tracker.edges.filter((e) => e.source === cur).forEach((e) => queue.push(e.target));
      }
      // loop 子节点跟随父节点可达性
      tracker.nodes.forEach((n) => {
        if (n.parentNodeId && reachable.has(n.parentNodeId)) reachable.add(n.nodeId);
      });

      // 2. 孤立节点检查——找出哪些边缺失
      for (const node of tracker.nodes) {
        if (SKIP_TYPES.has(node.flowNodeType) || node.flowNodeType === 'workflowStart') continue;
        if (!reachable.has(node.nodeId)) {
          // 找出哪些节点有出边指向它（帮助模型知道该从哪里补连线）
          const incomingEdges = tracker.edges.filter((e) => e.target === node.nodeId);
          if (incomingEdges.length === 0) {
            issues.push(
              `Node "${node.name}" (id=${node.nodeId}, type=${node.flowNodeType}) has no incoming edges — call add_edge to connect it from an upstream node`
            );
          } else {
            // 有入边但源节点不可达
            issues.push(
              `Node "${node.name}" (id=${node.nodeId}, type=${node.flowNodeType}) is not reachable — its upstream nodes may also be disconnected`
            );
          }
        }
      }

      // 3. 可达节点的 required inputs 和引用有效性
      for (const node of tracker.nodes) {
        if (!reachable.has(node.nodeId)) continue;
        if (SKIP_TYPES.has(node.flowNodeType)) continue;

        for (const inp of node.inputs) {
          const value = inp.value;

          // required 但未设置
          if (inp.required) {
            const isEmpty =
              value === undefined ||
              value === null ||
              value === '' ||
              (Array.isArray(value) && value.length === 0);
            if (isEmpty) {
              issues.push(
                `Node "${node.name}" (id=${node.nodeId}): required input "${inp.key}" (type=${inp.renderType ?? 'unknown'}) is not set`
              );
              continue;
            }
          }

          // 引用有效性 [nodeId, outputId]
          if (
            inp.renderType === 'reference' &&
            Array.isArray(value) &&
            value.length === 2 &&
            typeof value[0] === 'string' &&
            typeof value[1] === 'string'
          ) {
            const [refNodeId, refOutputId] = value as [string, string];
            if (refNodeId === 'VARIABLE_NODE_ID') continue;
            const refNode = tracker.nodes.find((n) => n.nodeId === refNodeId);
            if (!refNode) {
              issues.push(
                `Node "${node.name}" (id=${node.nodeId}): input "${inp.key}" references node "${refNodeId}" which does not exist — call get_available_references(${node.nodeId}) to find valid upstream outputs`
              );
            } else if (!refNode.outputs.find((o) => o.id === refOutputId)) {
              issues.push(
                `Node "${node.name}" (id=${node.nodeId}): input "${inp.key}" references output "${refOutputId}" on node "${refNode.name}" which does not exist — call get_available_references(${node.nodeId}) to find valid outputs`
              );
            }
          }
        }
      }

      return JSON.stringify({ valid: issues.length === 0, issues });
    }

    // ── get_node_config_schema ─────────────────────────────────────────────
    case 'get_node_config_schema': {
      if (!p) return 'error: invalid params';

      if (p.node_type === 'systemConfig') {
        return JSON.stringify({
          nodeType: 'systemConfig',
          description:
            'System configuration node. Its parameters are stored in app-level chatConfig, NOT in standard node inputs.',
          configurableByUser: [
            { key: 'welcomeText', description: '对话开场白，用户进入对话时显示的欢迎语' },
            {
              key: 'variables',
              description: '对话开始变量，用户填写后才能开始对话（如用户名、场景选择等）'
            },
            { key: 'questionGuide', description: '问题引导，在输入框旁展示推荐问题帮助用户提问' },
            { key: 'fileSelectConfig', description: '文件上传配置，允许用户上传文件/图片参与对话' },
            { key: 'ttsConfig', description: '语音合成（TTS）配置，将 AI 回复转为语音播报' },
            { key: 'whisperConfig', description: '语音输入配置，允许用户用麦克风输入' },
            { key: 'autoExecute', description: '自动执行，打开对话后无需用户输入即自动触发工作流' },
            { key: 'scheduledTriggerConfig', description: '定时触发配置，按计划定时执行工作流' },
            { key: 'chatInputGuide', description: '输入框引导文字，显示在对话输入框中提示用户' }
          ],
          note: 'To configure these, call ask_user_input with node_id of systemConfig and describe what the user should set.'
        });
      }

      const schema = getNodeConfigSchema(p.node_type as string, t);
      if (!schema) return `error: unknown node_type "${p.node_type}"`;
      return JSON.stringify(schema);
    }

    // ── get_available_references — DFS upstream from node_id ──────────────
    case 'get_available_references': {
      if (!p) return 'error: invalid params';
      const targetNodeId = p.node_id as string;

      // DFS upstream along tracker.edges
      const visited = new Set<string>();
      const stack = [targetNodeId];
      visited.add(targetNodeId);
      while (stack.length > 0) {
        const cur = stack.pop()!;
        for (const edge of tracker.edges) {
          if (edge.target === cur && !visited.has(edge.source)) {
            visited.add(edge.source);
            stack.push(edge.source);
          }
        }
      }
      visited.delete(targetNodeId); // exclude self

      const available = tracker.nodes
        .filter((n) => visited.has(n.nodeId) && n.flowNodeType !== 'systemConfig')
        .map((n) => ({
          nodeId: n.nodeId,
          nodeName: n.name,
          outputs: n.outputs.map((o) => ({
            outputId: o.id,
            outputLabel: o.label ?? o.key,
            valueType: o.valueType ?? 'any',
            referenceValue: [n.nodeId, o.id]
          }))
        }));

      return JSON.stringify({ available });
    }

    // ── get_node_detail — 查看节点实例的当前配置 ─────────────────────────
    case 'get_node_detail': {
      if (!p?.node_id) return JSON.stringify({ error: 'node_id required' });
      const nodeId = p.node_id as string;

      const trackerNode = tracker.nodes.find((n) => n.nodeId === nodeId);
      if (!trackerNode) return JSON.stringify({ error: `Node "${nodeId}" not found` });

      // systemConfig 节点：返回当前 chatConfig 实际值
      if (trackerNode.flowNodeType === 'systemConfig') {
        const chatConfig = getChatConfig();
        return JSON.stringify({
          nodeId: trackerNode.nodeId,
          name: trackerNode.name,
          flowNodeType: 'systemConfig',
          isSystemConfig: true,
          currentConfig: {
            welcomeText: chatConfig.welcomeText ?? '',
            variables: chatConfig.variables ?? [],
            questionGuide: chatConfig.questionGuide ?? { open: false },
            autoExecute: chatConfig.autoExecute ?? { open: false, defaultPrompt: '' },
            fileSelectConfig: chatConfig.fileSelectConfig ?? {
              canSelectFile: false,
              canSelectImg: false
            },
            ttsConfig: chatConfig.ttsConfig ?? { type: 'none' },
            whisperConfig: chatConfig.whisperConfig ?? {
              open: false,
              autoSend: false,
              autoTTSResponse: false
            },
            chatInputGuide: chatConfig.chatInputGuide ?? { open: false, customUrl: '' },
            scheduledTriggerConfig: chatConfig.scheduledTriggerConfig ?? null
          },
          note: 'Use update_system_config to modify these values. Only scheduledTriggerConfig requires user configuration.'
        });
      }

      // 普通节点：从 tracker 读取
      return JSON.stringify({
        nodeId: trackerNode.nodeId,
        name: trackerNode.name,
        flowNodeType: trackerNode.flowNodeType,
        inputs: trackerNode.inputs,
        outputs: trackerNode.outputs
      });
    }

    // ── add_node ───────────────────────────────────────────────────────────
    case 'add_node': {
      if (!p) return 'error: invalid params';

      // 去重：如果 tracker 中已存在相同 type+name 的节点，直接返回已有 nodeId
      const existingNode = tracker.nodes.find(
        (n) => n.flowNodeType === p.node_type && n.name === (p.node_name ?? p.node_type)
      );
      if (existingNode) {
        return JSON.stringify({
          success: true,
          nodeId: existingNode.nodeId,
          _note: `Node "${existingNode.name}" already exists, returning existing nodeId`
        });
      }

      const nodeId = getNanoid();

      const template = moduleTemplatesFlat.find((tmpl) => tmpl.flowNodeType === p.node_type);
      if (!template) return `error: unknown node_type "${p.node_type}"`;

      // Use the session-tracked position (stays near workflowStart, avoids far drift)
      const position = getAndAdvanceNodePos();

      const flowNode = nodeTemplate2FlowNode({ template, position, t });
      flowNode.id = nodeId;
      flowNode.data.nodeId = nodeId;
      if (p.node_name) flowNode.data.name = p.node_name;

      // Collect template outputs for tracker
      const templateOutputs: TrackerNodeOutput[] = flowNode.data.outputs
        .filter((o: FlowNodeOutputItemType) => o.type !== FlowNodeOutputTypeEnum.hidden)
        .map((o: FlowNodeOutputItemType) => ({
          id: String(o.id ?? o.key),
          key: o.key,
          label: o.label,
          valueType: String(o.valueType ?? 'any')
        }));

      // classifyQuestion ships with 3 default branches that have no connected edges
      // in copilot context — clear them so the model uses add_classifyQuestion_branch
      if (p.node_type === 'classifyQuestion') {
        flowNode.data.inputs = flowNode.data.inputs.map((inp: any) =>
          inp.key === 'agents' ? { ...inp, value: [] } : inp
        );
      }

      const newNodes = [flowNode];
      let loopStartNodeId: string | undefined;
      let loopEndNodeId: string | undefined;

      // Loop node: auto-create loopStart and loopEnd child nodes, matching the
      // behavior of the regular node template drag-and-drop (list.tsx).
      if (p.node_type === 'loop') {
        loopStartNodeId = getNanoid();
        loopEndNodeId = getNanoid();

        const startNode = nodeTemplate2FlowNode({
          template: LoopStartNode,
          position: { x: position.x + 60, y: position.y + 280 },
          parentNodeId: nodeId,
          t
        });
        startNode.id = loopStartNodeId;
        startNode.data.nodeId = loopStartNodeId;

        const endNode = nodeTemplate2FlowNode({
          template: LoopEndNode,
          position: { x: position.x + 420, y: position.y + 680 },
          parentNodeId: nodeId,
          t
        });
        endNode.id = loopEndNodeId;
        endNode.data.nodeId = loopEndNodeId;

        newNodes.push(startNode, endNode);

        // Update loop node's childrenNodeIdList so the canvas knows its children
        flowNode.data.inputs = flowNode.data.inputs.map((inp: any) =>
          inp.key === NodeInputKeyEnum.childrenNodeIdList
            ? { ...inp, value: [loopStartNodeId, loopEndNodeId] }
            : inp
        );

        // Add loop child nodes to tracker
        const startOutputs: TrackerNodeOutput[] = startNode.data.outputs
          .filter((o: FlowNodeOutputItemType) => o.type !== FlowNodeOutputTypeEnum.hidden)
          .map((o: FlowNodeOutputItemType) => ({
            id: String(o.id ?? o.key),
            key: o.key,
            label: o.label,
            valueType: String(o.valueType ?? 'any')
          }));
        const endOutputs: TrackerNodeOutput[] = endNode.data.outputs
          .filter((o: FlowNodeOutputItemType) => o.type !== FlowNodeOutputTypeEnum.hidden)
          .map((o: FlowNodeOutputItemType) => ({
            id: String(o.id ?? o.key),
            key: o.key,
            label: o.label,
            valueType: String(o.valueType ?? 'any')
          }));
        tracker.nodes.push({
          nodeId: loopStartNodeId,
          flowNodeType: 'loopStart',
          name: startNode.data.name,
          inputs: [],
          outputs: startOutputs,
          parentNodeId: nodeId,
          configuredInputKeys: new Set()
        });
        tracker.nodes.push({
          nodeId: loopEndNodeId,
          flowNodeType: 'loopEnd',
          name: endNode.data.name,
          inputs: [],
          outputs: endOutputs,
          parentNodeId: nodeId,
          configuredInputKeys: new Set()
        });
      }

      // Add to tracker — 存储模板默认 inputs，供 get_node_detail 使用（无需等待 React flush）
      const templateInputs: TrackerNodeInput[] = flowNode.data.inputs
        .filter((inp: any) => {
          const rt = inp.renderTypeList?.[0];
          return rt && rt !== 'hidden' && rt !== 'addInputParam' && rt !== 'fileSelect';
        })
        .map((inp: any) => ({
          key: inp.key,
          label: inp.label,
          value: inp.value,
          valueType: inp.valueType,
          renderType: inp.renderTypeList?.[0],
          required: inp.required ?? false
        }));

      tracker.nodes.push({
        nodeId,
        flowNodeType: p.node_type as string,
        name: (p.node_name as string) || flowNode.data.name,
        inputs: templateInputs,
        outputs: templateOutputs,
        configuredInputKeys: new Set(),
        // 从模板读取 catchError 支持状态（undefined=不支持，false=支持但默认关闭）
        catchError: (template as any).catchError
      });

      setNodes((prev) => [...prev.map((n) => ({ ...n, selected: false })), ...newNodes]);

      if (loopStartNodeId && loopEndNodeId) {
        return JSON.stringify({ success: true, nodeId, loopStartNodeId, loopEndNodeId });
      }
      return JSON.stringify({ success: true, nodeId });
    }

    // ── delete_node ────────────────────────────────────────────────────────
    case 'delete_node': {
      if (!p) return 'error: invalid params';
      const nodeId = p.node_id as string;

      // Silently skip protected nodes to avoid hallucination side-effects
      const PROTECTED_NODE_TYPES = new Set([
        'workflowStart',
        'systemConfig',
        'pluginConfig',
        'userGuide'
      ]);
      const targetNode = getNodes().find((n) => n.id === nodeId);
      if (!targetNode) return 'skipped: node not found';
      if (
        PROTECTED_NODE_TYPES.has(targetNode.type ?? '') ||
        PROTECTED_NODE_TYPES.has(targetNode.data?.flowNodeType ?? '')
      ) {
        return 'skipped: protected node cannot be deleted';
      }

      // Update tracker
      tracker.nodes = tracker.nodes.filter((n) => n.nodeId !== nodeId && n.parentNodeId !== nodeId);
      tracker.edges = tracker.edges.filter((e) => e.source !== nodeId && e.target !== nodeId);

      setNodes((prev) => prev.filter((n) => n.id !== nodeId && n.data.parentNodeId !== nodeId));
      setEdges((prev) => prev.filter((e) => e.source !== nodeId && e.target !== nodeId));
      onRemovePendingConfig(nodeId);
      return JSON.stringify({ success: true });
    }

    // ── add_classifyQuestion_branch ────────────────────────────────────────
    case 'add_classifyQuestion_branch': {
      if (!p) return 'error: invalid params';
      const branchKey = getNanoid();
      const nodeId = p.node_id as string;

      setNodes((prev) =>
        prev.map((node) => {
          if (node.id !== nodeId) return node;
          const agentsInput = node.data.inputs.find((inp: any) => inp.key === 'agents');
          if (!agentsInput) return node;
          const newAgents = [...(agentsInput.value as any[]), { value: p.value, key: branchKey }];
          return {
            ...node,
            data: {
              ...node.data,
              inputs: node.data.inputs.map((inp: any) =>
                inp.key === 'agents' ? { ...inp, value: newAgents } : inp
              )
            }
          };
        })
      );
      return JSON.stringify({ success: true, branchKey });
    }

    // ── delete_classifyQuestion_branch ─────────────────────────────────────
    case 'delete_classifyQuestion_branch': {
      if (!p) return 'error: invalid params';
      const nodeId = p.node_id as string;
      const key = p.key as string;

      // Update tracker edges
      tracker.edges = tracker.edges.filter(
        (e) => !(e.source === nodeId && e.sourceHandleKey === key)
      );

      setNodes((prev) =>
        prev.map((node) => {
          if (node.id !== nodeId) return node;
          const agentsInput = node.data.inputs.find((inp: any) => inp.key === 'agents');
          if (!agentsInput) return node;
          const newAgents = (agentsInput.value as any[]).filter((a) => a.key !== key);
          return {
            ...node,
            data: {
              ...node.data,
              inputs: node.data.inputs.map((inp: any) =>
                inp.key === 'agents' ? { ...inp, value: newAgents } : inp
              )
            }
          };
        })
      );
      // Remove edges from this branch handle
      setEdges((prev) =>
        prev.filter(
          (e) => !(e.source === nodeId && e.sourceHandle === resolveSourceHandle(nodeId, key))
        )
      );
      return JSON.stringify({ success: true });
    }

    // ── add_ifElseNode_branch ──────────────────────────────────────────────
    case 'add_ifElseNode_branch': {
      if (!p) return 'error: invalid params';
      const nodeId = p.node_id as string;

      // Compute branchIndex from tracker edges (count existing ifElse branch edges)
      const branchCount = tracker.edges.filter(
        (e) =>
          e.source === nodeId &&
          (e.sourceHandleKey === 'IF' ||
            e.sourceHandleKey.startsWith('ELSE IF') ||
            e.sourceHandleKey === 'ELSE')
      ).length;
      // New branch is inserted before ELSE, so its index = number of IF/ELSE IF branches
      // The handle pattern: IF (index 0), ELSE IF 1, ELSE IF 2, ..., ELSE (last)
      const branchIndex = branchCount > 0 ? branchCount : 1;
      const handleKey = `ELSE IF ${branchIndex}`;

      setNodes((prev) =>
        prev.map((node) => {
          if (node.id !== nodeId) return node;
          const listInput = node.data.inputs.find((inp: any) => inp.key === 'ifElseList');
          if (!listInput) return node;
          const newList = [...(listInput.value as any[]), { condition: 'AND', list: [{}] }];
          return {
            ...node,
            data: {
              ...node.data,
              inputs: node.data.inputs.map((inp: any) =>
                inp.key === 'ifElseList' ? { ...inp, value: newList } : inp
              )
            }
          };
        })
      );
      return JSON.stringify({ success: true, branchIndex, handleKey });
    }

    // ── delete_ifElseNode_branch ───────────────────────────────────────────
    case 'delete_ifElseNode_branch': {
      if (!p) return 'error: invalid params';
      const nodeId = p.node_id as string;
      const index = p.index as number;

      // Remove from tracker edges
      const branchHandle = index === 0 ? 'IF' : `ELSE IF ${index}`;
      tracker.edges = tracker.edges.filter(
        (e) => !(e.source === nodeId && e.sourceHandleKey === branchHandle)
      );

      setNodes((prev) =>
        prev.map((node) => {
          if (node.id !== nodeId) return node;
          const listInput = node.data.inputs.find((inp: any) => inp.key === 'ifElseList');
          if (!listInput) return node;
          const newList = [...(listInput.value as any[])];
          newList.splice(index, 1);
          return {
            ...node,
            data: {
              ...node.data,
              inputs: node.data.inputs.map((inp: any) =>
                inp.key === 'ifElseList' ? { ...inp, value: newList } : inp
              )
            }
          };
        })
      );
      // Remove the edge for this branch handle on canvas
      setEdges((prev) =>
        prev.filter(
          (e) =>
            !(e.source === nodeId && e.sourceHandle === resolveSourceHandle(nodeId, branchHandle))
        )
      );
      return JSON.stringify({ success: true });
    }

    // ── add_edge ───────────────────────────────────────────────────────────
    case 'add_edge': {
      if (!p) return 'error: invalid params';
      const sourceId = p.sourceNodeId as string;
      const targetId = p.targetNodeId as string;
      const hk = (p.source_handle_key as string) ?? 'right';
      const sourceHandle = resolveSourceHandle(sourceId, hk);
      const targetHandle = `${targetId}-target-left`;

      // Warn if either node is not tracked (but still proceed)
      const systemNodeTypes = ['workflowStart', 'globalVariable'];
      const sourceTracked = tracker.nodes.some((n) => n.nodeId === sourceId);
      const targetTracked = tracker.nodes.some((n) => n.nodeId === targetId);
      if (!sourceTracked && !systemNodeTypes.some((t) => sourceId.includes(t))) {
        console.warn(`[add_edge] sourceId "${sourceId}" not found in tracker.nodes`);
      }
      if (!targetTracked && !systemNodeTypes.some((t) => targetId.includes(t))) {
        console.warn(`[add_edge] targetId "${targetId}" not found in tracker.nodes`);
      }

      // Add to tracker
      const trackerExists = tracker.edges.some(
        (e) => e.source === sourceId && e.target === targetId && e.sourceHandleKey === hk
      );
      if (!trackerExists) {
        tracker.edges.push({
          source: sourceId,
          target: targetId,
          sourceHandleKey: hk,
          targetHandleKey: 'left'
        });
      }

      setEdges((prev) => {
        // Check if edge already exists
        const exists = prev.some(
          (e) => e.source === sourceId && e.target === targetId && e.sourceHandle === sourceHandle
        );
        if (exists) return prev;

        return [
          ...prev,
          {
            id: `edge_${getNanoid()}`,
            type: EDGE_TYPE,
            source: sourceId,
            sourceHandle,
            target: targetId,
            targetHandle
          }
        ];
      });
      return JSON.stringify({ success: true });
    }

    // ── delete_edge ────────────────────────────────────────────────────────
    case 'delete_edge': {
      if (!p) return 'error: invalid params';
      const sourceId = p.sourceNodeId as string;
      const targetId = p.targetNodeId as string;
      const hk = (p.source_handle_key as string) ?? 'right';
      const sourceHandle = resolveSourceHandle(sourceId, hk);

      // Remove from tracker
      const beforeCount = tracker.edges.length;
      tracker.edges = tracker.edges.filter(
        (e) => !(e.source === sourceId && e.target === targetId && e.sourceHandleKey === hk)
      );
      const deletedCount = beforeCount - tracker.edges.length;

      setEdges((prev) =>
        prev.filter(
          (e) =>
            !(e.source === sourceId && e.target === targetId && e.sourceHandle === sourceHandle)
        )
      );
      return JSON.stringify({ success: true, deletedCount });
    }

    // ── update_node_inputs ─────────────────────────────────────────────────
    case 'update_node_inputs': {
      if (!p) return 'error: invalid params';
      const nodeId = p.node_id as string;
      const inputUpdates = (p.inputs as Array<{ key: string; value: any }>) ?? [];
      if (inputUpdates.length === 0) return 'skipped: no inputs provided';

      // Model sometimes serializes array/object values as JSON strings
      // (e.g. reference values like "[\"nodeId\",\"key\"]"). Parse them back.
      // Also handles double-encoded strings where the model wraps the JSON in extra quotes:
      // e.g. '"[\"n3wJiv6GOHb5ahOX\",\"history\"]"' → '["n3wJiv6GOHb5ahOX","history"]' → array
      const parseValue = (val: any): any => {
        if (typeof val !== 'string') return val;
        let trimmed = val.trim();
        // Unwrap one level of JSON string encoding if wrapped in extra quotes
        if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
          try {
            const inner = JSON.parse(trimmed);
            if (typeof inner === 'string') trimmed = inner.trim();
          } catch {
            /* keep trimmed as-is */
          }
        }
        if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
          try {
            return JSON.parse(trimmed);
          } catch {
            /* keep as string */
          }
        }
        return val;
      };

      // Update tracker: mark configured input keys + 同步 inputs 值
      const trackerNode = tracker.nodes.find((n) => n.nodeId === nodeId);
      if (trackerNode) {
        for (const u of inputUpdates) {
          trackerNode.configuredInputKeys.add(u.key);
          // 同步 inputs 值到 tracker，确保 get_node_detail 无需依赖 React 状态
          const parsedVal = parseValue(u.value);
          const existingInput = trackerNode.inputs.find((inp) => inp.key === u.key);
          if (existingInput) {
            existingInput.value = parsedVal;
          } else {
            trackerNode.inputs.push({ key: u.key, value: parsedVal });
          }
        }

        // Sync dynamic outputs (extractKeys / userInputForms) to tracker
        const extractKeysUpdate = inputUpdates.find((u) => u.key === NodeInputKeyEnum.extractKeys);
        if (extractKeysUpdate) {
          const fields: ContextExtractAgentItemType[] = parseValue(extractKeysUpdate.value) ?? [];
          const newFieldOutputs: TrackerNodeOutput[] = fields.map((f) => ({
            id: f.key,
            key: f.key,
            label: `提取结果-${f.key}`,
            valueType: String(f.valueType ?? 'string')
          }));
          // Keep system outputs (those not matching new field keys)
          const newFieldKeys = new Set(fields.map((f) => f.key));
          trackerNode.outputs = [
            ...trackerNode.outputs.filter((o) => !newFieldKeys.has(o.key)),
            ...newFieldOutputs
          ];
        }

        const userInputFormsUpdate = inputUpdates.find(
          (u) => u.key === NodeInputKeyEnum.userInputForms
        );
        if (userInputFormsUpdate) {
          const forms: Array<{ key: string; label: string; valueType: string }> =
            parseValue(userInputFormsUpdate.value) ?? [];
          const newFormOutputs: TrackerNodeOutput[] = forms.map((f) => ({
            id: f.key,
            key: f.key,
            label: f.label,
            valueType: f.valueType ?? 'string'
          }));
          const newFormKeys = new Set(forms.map((f) => f.key));
          trackerNode.outputs = [
            ...trackerNode.outputs.filter((o) => !newFormKeys.has(o.key)),
            ...newFormOutputs
          ];
        }
      }

      setNodes((prev) =>
        prev.map((node) => {
          if (node.id !== nodeId) return node;

          const updatedInputs = node.data.inputs.map((inp: any) => {
            const update = inputUpdates.find((u) => u.key === inp.key);
            if (!update) return inp;
            const parsedValue = parseValue(update.value);
            // When value is a valid reference array [sourceNodeId, outputId], activate reference mode.
            // Guard: must be exactly 2 non-empty strings; ignore malformed arrays (e.g. missing nodeId).
            if (Array.isArray(parsedValue)) {
              const isValidRef =
                parsedValue.length === 2 &&
                typeof parsedValue[0] === 'string' &&
                parsedValue[0].length > 0 &&
                typeof parsedValue[1] === 'string' &&
                parsedValue[1].length > 0;
              if (isValidRef) {
                const refIdx = (inp.renderTypeList ?? []).findIndex(
                  (t: string) => t === FlowNodeInputTypeEnum.reference
                );
                if (refIdx !== -1) {
                  return { ...inp, value: parsedValue, selectedTypeIndex: refIdx };
                }
              }
            }
            if (inp.key === 'ifElseList') {
              console.log(
                '[update_node_inputs] ifElseList value:',
                JSON.stringify(parsedValue, null, 2)
              );
            }
            return { ...inp, value: parsedValue };
          });

          // If extractKeys was updated, sync the node's outputs accordingly.
          // Keep all non-field outputs (system outputs) and replace field outputs.
          const extractKeysCanvasUpdate = inputUpdates.find(
            (u) => u.key === NodeInputKeyEnum.extractKeys
          );
          if (extractKeysCanvasUpdate) {
            const fields: ContextExtractAgentItemType[] =
              parseValue(extractKeysCanvasUpdate.value) ?? [];
            const newFieldKeys = new Set(fields.map((f) => f.key));
            // Preserve system outputs (success, fields, error...) by keeping outputs whose
            // key does NOT match any of the new field keys.
            const systemOutputs = node.data.outputs.filter(
              (o: FlowNodeOutputItemType) => !newFieldKeys.has(o.key)
            );
            const fieldOutputs: FlowNodeOutputItemType[] = fields.map((f) => ({
              id: f.key,
              key: f.key,
              label: `提取结果-${f.key}`,
              valueType: f.valueType ?? WorkflowIOValueTypeEnum.string,
              type: FlowNodeOutputTypeEnum.static
            }));
            console.log('[update_node_inputs] extractKeys sync:', { fields, fieldOutputs });
            return {
              ...node,
              data: {
                ...node.data,
                inputs: updatedInputs,
                outputs: [...systemOutputs, ...fieldOutputs]
              }
            };
          }

          // If userInputForms was updated, sync outputs: keep non-field outputs.
          const userInputFormsCanvasUpdate = inputUpdates.find(
            (u) => u.key === NodeInputKeyEnum.userInputForms
          );
          if (userInputFormsCanvasUpdate) {
            const forms: Array<{ key: string; label: string; valueType: string }> =
              parseValue(userInputFormsCanvasUpdate.value) ?? [];
            const newFormKeys = new Set(forms.map((f) => f.key));
            const systemOutputs = node.data.outputs.filter(
              (o: FlowNodeOutputItemType) => !newFormKeys.has(o.key)
            );
            const formFieldOutputs: FlowNodeOutputItemType[] = forms.map((f) => ({
              id: f.key,
              key: f.key,
              label: f.label,
              valueType: (f.valueType as WorkflowIOValueTypeEnum) ?? WorkflowIOValueTypeEnum.string,
              type: FlowNodeOutputTypeEnum.static
            }));
            return {
              ...node,
              data: {
                ...node.data,
                inputs: updatedInputs,
                outputs: [...systemOutputs, ...formFieldOutputs]
              }
            };
          }

          return { ...node, data: { ...node.data, inputs: updatedInputs } };
        })
      );
      return JSON.stringify({ success: true });
    }

    // ── ask_user_input (Human-in-the-loop) ────────────────────────────────
    // 调用此工具会立即暂停迭代循环，等待用户完成配置后才继续对话
    case 'ask_user_input': {
      if (!p) return 'error: invalid params';
      const items =
        (p.items as Array<{ node_id: string; node_name: string; description: string }>) ?? [];
      for (const item of items) {
        onAddPendingConfig({
          nodeId: item.node_id,
          nodeName: item.node_name,
          description: item.description
        });
      }
      // 返回 "pause:" 前缀，通知迭代循环立即停止并保存上下文
      return `pause: ${JSON.stringify({ itemCount: items.length, message: p.message ?? '' })}`;
    }

    // ── set_node_catch_error — 开启/关闭节点的错误捕获 ───────────────────
    case 'set_node_catch_error': {
      if (!p) return 'error: invalid params';
      const nodeId = p.node_id as string;
      const enable = p.enable as boolean;

      // 更新 tracker 中的 catchError 状态
      const trackerNode = tracker.nodes.find((n) => n.nodeId === nodeId);
      if (!trackerNode) return JSON.stringify({ error: `Node "${nodeId}" not found` });
      if (trackerNode.catchError === undefined) {
        return JSON.stringify({
          error: `Node "${trackerNode.name}" does not support error catching`
        });
      }
      trackerNode.catchError = enable;

      // 更新 React 画布节点属性
      onChangeNode({ nodeId, type: 'attr', key: 'catchError', value: enable });

      // 关闭时同时移除 catch 边
      if (!enable) {
        setEdges((prev) =>
          prev.filter(
            (e) => !(e.source === nodeId && e.sourceHandle === `${nodeId}-source_catch-right`)
          )
        );
        tracker.edges = tracker.edges.filter(
          (e) => !(e.source === nodeId && e.sourceHandleKey === 'catch')
        );
      }

      return JSON.stringify({ success: true, catchError: enable });
    }

    // ── update_system_config — 更新 appDetail.chatConfig ──────────────────
    case 'update_system_config': {
      if (!p) return 'error: invalid params';
      const configs = p.configs as Array<{ key: string; value: any }>;
      if (!Array.isArray(configs) || configs.length === 0) {
        return 'error: configs must be a non-empty array';
      }
      // 允许设置的 key 白名单（scheduledTriggerConfig 需要用户操作，不在此列）
      const ALLOWED_KEYS = new Set([
        'welcomeText',
        'variables',
        'questionGuide',
        'autoExecute',
        'fileSelectConfig',
        'ttsConfig',
        'whisperConfig',
        'chatInputGuide'
      ]);
      const rejected: string[] = [];
      const applied: string[] = [];
      setChatConfig((prev) => {
        const next = { ...prev };
        for (const { key, value } of configs) {
          if (!ALLOWED_KEYS.has(key)) {
            rejected.push(key);
            continue;
          }
          (next as any)[key] = value;
          applied.push(key);
        }
        return next;
      });
      return JSON.stringify({
        success: true,
        applied,
        ...(rejected.length > 0
          ? { rejected, note: 'Rejected keys require user configuration' }
          : {})
      });
    }

    default:
      return `error: unknown tool "${functionName}"`;
  }
}

// ─── ToolCallBubble (compact row within a group) ──────────────────────────────

const ToolCallRow = React.memo(
  ({ msg, getNodes }: { msg: ToolCallMessage; getNodes: () => Node<FlowNodeItemType>[] }) => {
    const backendResult = msg.result ? safeParseJson(msg.result) : null;

    return (
      <Flex alignItems="center" px={3} py={1} gap={2} fontSize="xs">
        {msg.status === 'calling' ? (
          <Spinner size="xs" color="primary.500" flexShrink={0} />
        ) : msg.status === 'error' ? (
          <MyIcon name="common/closeLight" w={3} color="red.500" flexShrink={0} />
        ) : (
          <MyIcon name="common/check" w={3} color="green.500" flexShrink={0} />
        )}

        <Box fontFamily="mono" fontWeight="medium" color="myGray.700" flex={1} noOfLines={1}>
          {TOOL_LABELS[msg.functionName] ?? msg.functionName}
        </Box>

        {/* Inline summary */}
        {msg.status === 'done' && backendResult && (
          <Box fontSize="xs" flexShrink={0}>
            {backendResult.valid === true && <Box color="green.600">✓</Box>}
            {backendResult.valid === false && (
              <Box color="red.500">✗ {((backendResult.issues as string[]) ?? []).length}问题</Box>
            )}
            {backendResult.totalNodes != null && backendResult.valid == null && (
              <Box color="myGray.500">
                {backendResult.totalNodes}节点·{backendResult.totalEdges}边
              </Box>
            )}
            {backendResult._note && <Box color="myGray.400">已存在</Box>}
          </Box>
        )}
      </Flex>
    );
  }
);
ToolCallRow.displayName = 'ToolCallRow';

/** 将连续的 tool 消息合并为一个分组气泡 */
const ToolCallGroup = React.memo(
  ({ tools, getNodes }: { tools: ToolCallMessage[]; getNodes: () => Node<FlowNodeItemType>[] }) => {
    const [expanded, setExpanded] = useState(false);
    const allDone = tools.every((t) => t.status === 'done');
    const hasError = tools.some((t) => t.status === 'error');
    const calling = tools.some((t) => t.status === 'calling');

    // 单个工具时直接展开显示
    const isSingle = tools.length === 1;

    // 如果只有一个验证工具，显示详细信息
    const singleValidation =
      isSingle && tools[0].functionName === 'validate_workflow'
        ? safeParseJson(tools[0].result ?? '')
        : null;

    return (
      <Box
        mb={2}
        ml={8}
        borderRadius="md"
        border="1px solid"
        borderColor={hasError ? 'red.200' : 'myGray.150'}
        bg={hasError ? 'red.50' : 'myGray.25'}
        overflow="hidden"
      >
        {/* Header */}
        <Flex
          alignItems="center"
          px={3}
          py={1.5}
          gap={2}
          cursor={!isSingle ? 'pointer' : 'default'}
          onClick={() => !isSingle && setExpanded((v) => !v)}
          _hover={!isSingle ? { bg: 'myGray.50' } : {}}
        >
          {calling ? (
            <Spinner size="xs" color="primary.500" flexShrink={0} />
          ) : hasError ? (
            <MyIcon name="common/closeLight" w={3.5} color="red.500" flexShrink={0} />
          ) : (
            <MyIcon name="common/check" w={3.5} color="green.500" flexShrink={0} />
          )}

          <Box fontFamily="mono" fontSize="xs" fontWeight="medium" color="myGray.700" flex={1}>
            {isSingle ? TOOL_LABELS[tools[0].functionName] ?? tools[0].functionName : ''}
          </Box>

          {/* Single validation inline result */}
          {singleValidation && allDone && (
            <Box fontSize="xs">
              {singleValidation.valid === true && <Box color="green.600">✓ 验证通过</Box>}
              {singleValidation.valid === false && (
                <Box color="red.500">
                  ✗ {((singleValidation.issues as string[]) ?? []).length} 个问题
                </Box>
              )}
            </Box>
          )}

          <Badge
            fontSize="10px"
            variant="subtle"
            colorScheme={hasError ? 'red' : calling ? 'blue' : 'green'}
          >
            {calling ? '执行中' : hasError ? '失败' : '完成'}
          </Badge>

          {!isSingle && (
            <MyIcon
              name={expanded ? 'core/chat/chevronUp' : 'core/chat/chevronDown'}
              w={3}
              color="myGray.400"
            />
          )}
        </Flex>

        {/* Expanded details: show individual rows */}
        {(expanded || isSingle) && tools.length > 1 && (
          <Box borderTop="1px solid" borderColor="myGray.100">
            {tools.map((tool) => (
              <ToolCallRow key={tool.id} msg={tool} getNodes={getNodes} />
            ))}
          </Box>
        )}

        {/* Single tool: show validation issues if any */}
        {isSingle && singleValidation?.valid === false && (
          <Box px={3} pb={2} pt={1} borderTop="1px solid" borderColor="myGray.100">
            <Box fontSize="xs" color="red.500">
              {((singleValidation.issues as string[]) ?? []).map((issue: string, i: number) => (
                <Box key={i}>· {issue}</Box>
              ))}
            </Box>
          </Box>
        )}
      </Box>
    );
  }
);
ToolCallGroup.displayName = 'ToolCallGroup';

// ─── CopilotPanel ─────────────────────────────────────────────────────────────

const CopilotPanel = ({ onClose }: { onClose: () => void }) => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { llmModelList, defaultModels } = useSystemStore();

  const { setNodes, setEdges, workflowStartNode, getNodeList, getNodes, edges } =
    useContextSelector(WorkflowBufferDataContext, (v) => v);
  const { onChangeNode } = useContextSelector(WorkflowActionsContext, (v) => v);
  const { fitView, getNode } = useReactFlow();
  const autoLayout = useWorkflowAutoLayout();

  // 读取和更新 chatConfig（用于 update_system_config 工具）
  const appDetail = useContextSelector(AppContext, (v) => v.appDetail);
  const setAppDetail = useContextSelector(AppContext, (v) => v.setAppDetail);
  const getChatConfig = useMemoizedFn(() => appDetail.chatConfig ?? {});
  const setChatConfig = useMemoizedFn((updater: (prev: AppChatConfigType) => AppChatConfigType) => {
    setAppDetail((prev) => ({
      ...prev,
      chatConfig: updater(prev.chatConfig ?? {})
    }));
  });

  const [selectedModel, setSelectedModel] = useState(defaultModels.llm?.model || '');
  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [inputValue, setInputValue] = useState('');
  const [abortController, setAbortController] = useState<AbortController | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const [pendingConfigs, setPendingConfigs] = useState<PendingConfigItem[]>([]);
  const trackerRef = useRef<LocalTracker | null>(null);
  // Thinking indicator: true when model is processing but no output yet (or between tool calls)
  const [isThinking, setIsThinking] = useState(false);
  // Tracks the next canvas position for copilot-generated nodes (reset each request)
  const nextNodePosRef = useRef<{ x: number; y: number }>({ x: 500, y: 400 });
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const modelList = llmModelList.map((m) => ({ label: m.name, value: m.model }));

  const scrollToBottom = useMemoizedFn(() => {
    setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 50);
  });
  useEffect(() => {
    scrollToBottom();
  }, [messages, scrollToBottom]);

  const focusNode = useMemoizedFn((nodeId: string) => {
    const node = getNode(nodeId);
    if (node) fitView({ nodes: [node], padding: 0.6, duration: 300 });
  });

  /** Returns the current slot position and advances to the next one (350px right) */
  const getAndAdvanceNodePos = useMemoizedFn(() => {
    const pos = { ...nextNodePosRef.current };
    nextNodePosRef.current = { x: pos.x + 350, y: pos.y };
    return pos;
  });

  const addPendingConfig = useMemoizedFn((item: PendingConfigItem) => {
    setPendingConfigs((prev) => {
      // Avoid duplicate entries for same nodeId
      if (prev.some((c) => c.nodeId === item.nodeId)) return prev;
      return [...prev, item];
    });
  });

  const removePendingConfig = useMemoizedFn((nodeId: string) => {
    setPendingConfigs((prev) => prev.filter((c) => c.nodeId !== nodeId));
  });

  // ── Message helpers ───────────────────────────────────────────────────────

  const appendText = useMemoizedFn((role: 'user' | 'assistant', text: string) => {
    if (role === 'assistant') setIsThinking(false); // model is outputting — stop thinking
    setMessages((prev) => {
      const last = prev[prev.length - 1];
      if (last?.kind === 'text' && last.role === role) {
        return [...prev.slice(0, -1), { ...last, content: last.content + text }];
      }
      return [...prev, { kind: 'text', id: getNanoid(), role, content: text }];
    });
  });

  // 暂存 finalizeToolCall 先于 addToolCall 执行的结果（竞态处理）
  const earlyFinalizedRef = useRef(
    new Map<string, { params: string; status: 'done' | 'error'; result: string }>()
  );

  const addToolCall = useMemoizedFn((tool: CopilotToolCallEvent) => {
    setIsThinking(false);
    setMessages((prev) => {
      if (prev.some((m) => m.kind === 'tool' && m.id === tool.id)) return prev;
      // 检查是否 finalizeToolCall 已经先执行了（竞态），如果是，直接用最终状态创建
      const earlyResult = earlyFinalizedRef.current.get(tool.id);
      if (earlyResult) {
        earlyFinalizedRef.current.delete(tool.id);
        return [
          ...prev,
          {
            kind: 'tool' as const,
            id: tool.id,
            functionName: tool.functionName,
            params: earlyResult.params,
            status: earlyResult.status,
            result: earlyResult.result
          }
        ];
      }
      return [
        ...prev,
        {
          kind: 'tool' as const,
          id: tool.id,
          functionName: tool.functionName,
          params: '',
          status: 'calling' as const
        }
      ];
    });
  });

  const updateToolParams = useMemoizedFn(({ id, params }: { id: string; params: string }) => {
    setMessages((prev) =>
      prev.map((m) => (m.kind === 'tool' && m.id === id ? { ...m, params: m.params + params } : m))
    );
  });

  const finalizeToolCall = useMemoizedFn((tool: CopilotToolCallEvent): string => {
    const execResult = executeTool({
      functionName: tool.functionName,
      params: tool.params,
      tracker: trackerRef.current!,
      setNodes,
      setEdges,
      getNodes,
      workflowStartNodeId: workflowStartNode?.nodeId,
      getAndAdvanceNodePos,
      t,
      toast,
      onAddPendingConfig: addPendingConfig,
      onRemovePendingConfig: removePendingConfig,
      getChatConfig,
      setChatConfig,
      onChangeNode
    });
    setIsThinking(true);

    const finalStatus = execResult.startsWith('error') ? 'error' : 'done';

    if (finalStatus === 'error') {
      abortControllerRef.current?.abort();
    }

    setMessages((prev) => {
      const exists = prev.some((m) => m.kind === 'tool' && m.id === tool.id);
      if (exists) {
        // 正常路径：addToolCall 已创建了 'calling' 消息，更新为最终状态
        return prev.map((m) =>
          m.kind === 'tool' && m.id === tool.id
            ? { ...m, params: tool.params, status: finalStatus, result: execResult }
            : m
        );
      }
      // 竞态：addToolCall 的 updater 还没执行。不在这里新增消息，
      // 将结果暂存到 earlyFinalizedRef，由 addToolCall 统一创建。
      earlyFinalizedRef.current.set(tool.id, {
        params: tool.params,
        status: finalStatus,
        result: execResult
      });
      return prev;
    });

    return execResult;
  });

  // ── Core request logic ────────────────────────────────────────────────────
  // 最大迭代次数（防止无限循环）
  const MAX_COPILOT_ITERATIONS = 100;
  const copilotIterationCountRef = useRef(0);
  // 验证失败后强制修复的重试计数（防止无限循环，最多重试 2 次）
  const MAX_VALIDATION_RETRIES = 2;
  const validationRetryCountRef = useRef(0);
  // 跨迭代的工具调用签名追踪，检测连续重复（如反复 add_node 同类型节点）
  const toolCallSignaturesRef = useRef(new Set<string>());
  // 连续无新操作的迭代计数（如果连续2轮都是重复调用，终止循环）
  const staleIterationCountRef = useRef(0);
  /**
   * ask_user_input 暂停时保存的消息上下文。
   * 用户点击"完成配置"后，携带这些消息恢复对话，保证上下文连贯。
   */
  const pausedMessagesRef = useRef<Array<Record<string, unknown>> | null>(null);

  /**
   * 单轮迭代：发起一次 SSE 请求，执行前端工具，然后判断是否需要继续。
   * llmMessages 是完整的 LLM 对话历史（不含 system prompt，后端重建）。
   * sessionController 是跨迭代的会话级 AbortController，保持 Stop 按钮始终有效。
   */
  const runCopilotIteration = useMemoizedFn(
    async (llmMessages: Array<Record<string, unknown>>): Promise<void> => {
      // 会话已取消（用户点击了 Stop）
      const sessionController = abortControllerRef.current;
      if (!sessionController || sessionController.signal.aborted) return;

      copilotIterationCountRef.current += 1;
      if (copilotIterationCountRef.current > MAX_COPILOT_ITERATIONS) {
        console.warn('[Copilot] 已达到最大迭代次数，停止');
        return;
      }

      // 使用持久化的 tracker（在 runCopilotRequest 中初始化，跨迭代持续使用）
      // tracker 是同步更新的可变对象，不受 React 批处理影响
      const tracker = trackerRef.current!;

      // 从 tracker（而非 React 状态）构建 currentWorkflow 发给后端
      // 这样 system prompt 中的 "Current Workflow State" 总是反映真实最新状态
      const currentNodes = tracker.nodes.map((n) => ({
        nodeId: n.nodeId,
        flowNodeType: n.flowNodeType,
        name: n.name,
        parentNodeId: n.parentNodeId,
        outputs: n.outputs.map((o) => ({
          id: o.id,
          key: o.key,
          label: o.label,
          valueType: o.valueType
        }))
      }));
      const currentEdges = tracker.edges.map((e) => ({
        source: e.source,
        target: e.target,
        sourceHandleKey: e.sourceHandleKey,
        targetHandleKey: e.targetHandleKey
      }));

      const toolParamsAcc: Record<string, string> = {};

      // 收集本轮数据（用于构建下一轮的 messages）
      type IterToolCall = {
        id: string;
        functionName: string;
        params: string;
        result: string; // 前端统一执行结果
      };
      const iterToolCalls: IterToolCall[] = [];
      let iterAssistantText = '';
      let iterHasError = false;

      // 为本次 SSE 流创建独立的 AbortController，并与会话级 controller 联动
      const sseController = new AbortController();

      // 用 Promise.race 保证 abort 时立即退出 await，
      // 因为 fetchEventSource 在某些情况下 abort 后不调用 onclose/onerror，导致 await 永久挂起
      let abortResolve: () => void;
      const abortPromise = new Promise<void>((resolve) => {
        abortResolve = resolve;
      });
      const onSessionAbort = () => {
        sseController.abort();
        abortResolve();
      };
      sessionController.signal.addEventListener('abort', onSessionAbort, { once: true });

      try {
        await Promise.race([
          onWorkflowCopilot({
            model: selectedModel,
            messages: llmMessages as any,
            currentWorkflow: { nodes: currentNodes, edges: currentEdges },
            onText: (text) => {
              if (!sseController.signal.aborted) {
                iterAssistantText += text;
                appendText('assistant', text);
              }
            },
            onToolCall: (tool) => {
              if (!sseController.signal.aborted) {
                toolParamsAcc[tool.id] = '';
                addToolCall(tool);
              }
            },
            onToolParams: ({ id, params }) => {
              if (!sseController.signal.aborted) {
                toolParamsAcc[id] = (toolParamsAcc[id] ?? '') + params;
                updateToolParams({ id, params });
              }
            },
            onToolResponse: (tool) => {
              if (!sseController.signal.aborted) {
                const accParams = toolParamsAcc[tool.id] || tool.params;
                const mergedTool = { ...tool, params: accParams };
                const result = finalizeToolCall(mergedTool);
                iterToolCalls.push({
                  id: tool.id,
                  functionName: tool.functionName,
                  params: accParams,
                  result
                });
                if (result.startsWith('error')) {
                  iterHasError = true;
                }
              }
            },
            abortController: sseController
          }),
          abortPromise // abort 时立即 resolve，不再等待 SSE 可能的挂起
        ]);
      } catch (err) {
        if (!sseController.signal.aborted && !sessionController.signal.aborted) {
          console.error('[Copilot] stream error:', err);
        }
      } finally {
        sessionController.signal.removeEventListener('abort', onSessionAbort);
        setIsThinking(false);
        // 清理：SSE 流结束后，所有 toolResponse 应该已处理完毕
        // 任何仍处于 'calling' 状态的工具消息都是残留状态（SSE 中断/竞态），标记为 'done'
        setMessages((prev) =>
          prev.map((m) =>
            m.kind === 'tool' && m.status === 'calling' ? { ...m, status: 'done' } : m
          )
        );
      }

      // ── 判断是否发起下一轮 ────────────────────────────────────────────────
      // 先检查是否有 ask_user_input 触发的暂停（human-in-the-loop）
      const pauseTool = iterToolCalls.find((tc) => tc.result.startsWith('pause:'));
      if (pauseTool && !sessionController.signal.aborted) {
        // 构建完整消息（含本轮工具调用+结果），保存到 pausedMessagesRef
        // 用户点击"完成配置"时，以这些消息为基础继续对话
        const assistantMsg = {
          role: 'assistant',
          content: iterAssistantText || null,
          tool_calls: iterToolCalls.map((tc) => ({
            id: tc.id,
            type: 'function',
            function: { name: tc.functionName, arguments: tc.params }
          }))
        };
        const toolResultMsgs = iterToolCalls.map((tc) => ({
          role: 'tool',
          tool_call_id: tc.id,
          content: tc.result
        }));
        pausedMessagesRef.current = [...llmMessages, assistantMsg, ...toolResultMsgs] as Array<
          Record<string, unknown>
        >;
        // 循环到此终止，等待用户交互
        return;
      }

      // 条件：本轮有工具调用 && 无前端错误 && 会话未取消
      if (iterToolCalls.length > 0 && !iterHasError && !sessionController.signal.aborted) {
        // ── 重复工具调用检测 ──
        // 为每个 mutation 工具生成签名，检测跨迭代的重复操作
        let hasNewWork = false;
        for (const tc of iterToolCalls) {
          // 查询工具（get_*、validate_*）不计入重复检测
          if (tc.functionName.startsWith('get_') || tc.functionName === 'validate_workflow') {
            continue;
          }
          const sig = `${tc.functionName}:${tc.params}`;
          if (!toolCallSignaturesRef.current.has(sig)) {
            toolCallSignaturesRef.current.add(sig);
            hasNewWork = true;
          }
        }
        // 如果本轮所有 mutation 工具都是重复的，递增 stale 计数
        if (
          !hasNewWork &&
          iterToolCalls.some(
            (tc) => !tc.functionName.startsWith('get_') && tc.functionName !== 'validate_workflow'
          )
        ) {
          staleIterationCountRef.current += 1;
          if (staleIterationCountRef.current >= 2) {
            console.warn('[Copilot] 检测到连续重复工具调用，终止迭代');
            appendText(
              'assistant',
              '\n\n⚠️ 检测到重复操作，已自动停止。请检查当前工作流状态，或提供更明确的指令。'
            );
            return;
          }
        } else {
          staleIterationCountRef.current = 0;
        }

        // 检查本轮是否有验证失败
        const lastValidation = iterToolCalls.find((tc) => tc.functionName === 'validate_workflow');
        let validationFailed = false;
        if (lastValidation) {
          try {
            const result = JSON.parse(lastValidation.result);
            validationFailed = result.valid === false;
          } catch {}
        }

        // 构建 assistant 消息（含 tool_calls）
        const assistantMsg = {
          role: 'assistant',
          content: iterAssistantText || null,
          tool_calls: iterToolCalls.map((tc) => ({
            id: tc.id,
            type: 'function',
            function: { name: tc.functionName, arguments: tc.params }
          }))
        };

        // 构建工具结果消息：使用前端统一执行结果
        const toolResultMsgs = iterToolCalls.map((tc) => ({
          role: 'tool',
          tool_call_id: tc.id,
          content: tc.result
        }));

        const newMessages = [...llmMessages, assistantMsg, ...toolResultMsgs];

        // 等待 React 批量状态更新（setNodes/setEdges）完成，让画布视觉上同步
        // 注意：正确性不依赖于此延迟，tracker 才是 source of truth
        await new Promise((resolve) => setTimeout(resolve, 20));

        if (!sessionController.signal.aborted) {
          setIsThinking(true);
          await runCopilotIteration(newMessages as Array<Record<string, unknown>>);
        }
      }
      // 无工具调用（LLM 给出纯文本回复），但可能存在未修复的验证问题 → 强制重试
      else if (
        iterToolCalls.length === 0 &&
        !sessionController.signal.aborted &&
        validationRetryCountRef.current < MAX_VALIDATION_RETRIES
      ) {
        // 从消息历史中查找最后一次 validate_workflow 的结果
        const lastValidateResult = findLastValidationResult(llmMessages);
        if (lastValidateResult && !lastValidateResult.valid) {
          validationRetryCountRef.current += 1;
          const retryMessages = [
            ...llmMessages,
            ...(iterAssistantText ? [{ role: 'assistant', content: iterAssistantText }] : []),
            {
              role: 'user',
              content:
                'The workflow still has validation issues that need to be fixed. Please use tools to fix all issues, then call validate_workflow again.'
            }
          ];

          await new Promise((resolve) => setTimeout(resolve, 20));

          if (!sessionController.signal.aborted) {
            setIsThinking(true);
            await runCopilotIteration(retryMessages as Array<Record<string, unknown>>);
          }
        }
      }
      // 无工具调用且无验证问题（或已达重试上限）→ 自然结束，由 runCopilotRequest 的 finally 触发 autoLayout
    }
  );

  /**
   * 用户触发的入口：创建会话级 AbortController（Stop 按钮全程有效），
   * 初始化状态、构建首轮 messages，然后驱动迭代循环。
   */
  const runCopilotRequest = useMemoizedFn(
    async (
      userMsg: string,
      history: Array<{ role: string; content: string }>,
      skipAppend = false
    ) => {
      if (!skipAppend) {
        setMessages((prev) => [
          ...prev,
          { kind: 'text', id: getNanoid(), role: 'user', content: userMsg }
        ]);
      }

      // 初始化节点放置位置：在 workflowStart 右侧开始排列
      const allNodes = getNodes();
      const startNode = allNodes.find((n) => n.data.flowNodeType === 'workflowStart');
      const startX = startNode?.position?.x ?? 100;
      const startY = startNode?.position?.y ?? 400;
      const userNodes = allNodes.filter((n) => {
        const ft = n.data.flowNodeType;
        return !['systemConfig', 'pluginConfig', 'userGuide', 'workflowStart'].includes(ft ?? '');
      });
      const existingMaxX = userNodes.length
        ? Math.max(...userNodes.map((n) => (n.position?.x ?? 0) + (n.width ?? 300)))
        : startX;
      const cappedStartX = Math.min(existingMaxX + 60, startX + 350 * 5);
      nextNodePosRef.current = { x: Math.max(cappedStartX, startX + 350), y: startY };

      setIsThinking(true);

      // 创建会话级 AbortController（跨所有迭代，保持 Stop 按钮全程有效）
      const sessionController = new AbortController();
      abortControllerRef.current = sessionController;
      setAbortController(sessionController);

      // 构建首轮 LLM messages
      // 如果有暂停的上下文（ask_user_input 触发的暂停），在其后追加用户确认消息
      // 否则从文本历史 + 用户消息构建
      const initialLlmMessages: Array<Record<string, unknown>> = pausedMessagesRef.current
        ? [...pausedMessagesRef.current, { role: 'user', content: userMsg }]
        : [
            ...history.map((h) => ({ role: h.role, content: h.content })),
            { role: 'user', content: userMsg }
          ];

      copilotIterationCountRef.current = 0;
      validationRetryCountRef.current = 0;
      toolCallSignaturesRef.current = new Set();
      staleIterationCountRef.current = 0;
      pausedMessagesRef.current = null;

      // 初始化 tracker：从当前 React 画布状态创建可变快照
      // tracker 跨所有迭代持续使用，工具调用同步更新 tracker
      // 这样避免了 React 异步批处理导致的 getNodeList() 返回旧数据问题
      const EXCLUDED_TYPES = new Set(['pluginConfig', 'userGuide']);
      const initialTrackerNodes = getNodeList()
        .filter((n) => !EXCLUDED_TYPES.has(n.flowNodeType))
        .map((n) => {
          // 从 React 画布读取完整 inputs（会话开始时 React 状态是准确的）
          const canvasNode = getNodes().find((cn) => cn.id === n.nodeId);
          const inputs: TrackerNodeInput[] = canvasNode
            ? canvasNode.data.inputs
                .filter((inp: any) => {
                  const rt = inp.renderTypeList?.[0];
                  return rt && rt !== 'hidden' && rt !== 'addInputParam' && rt !== 'fileSelect';
                })
                .map((inp: any) => ({
                  key: inp.key,
                  label: inp.label,
                  value: inp.value,
                  valueType: inp.valueType,
                  renderType: inp.renderTypeList?.[0],
                  required: inp.required ?? false
                }))
            : [];
          return {
            nodeId: n.nodeId,
            flowNodeType: n.flowNodeType,
            name: n.name,
            parentNodeId: n.parentNodeId,
            inputs,
            outputs: n.outputs
              .filter((o: any) => o.type !== FlowNodeOutputTypeEnum.hidden)
              .map((o: any) => ({
                id: o.id as string,
                key: o.key as string,
                label: o.label as string | undefined,
                valueType: o.valueType as string | undefined
              })),
            configuredInputKeys: new Set<string>(),
            // 从画布读取 catchError 状态（undefined=不支持，false=未开启，true=已开启）
            catchError: (canvasNode?.data as any)?.catchError
          };
        });
      const initialTrackerEdges = edges.map((e: any) => ({
        source: e.source as string,
        target: e.target as string,
        sourceHandleKey: e.sourceHandle
          ? (e.sourceHandle as string).split('-source-')[1] ?? 'right'
          : 'right',
        targetHandleKey: 'left'
      }));
      trackerRef.current = {
        nodes: initialTrackerNodes,
        edges: initialTrackerEdges
      };

      try {
        await runCopilotIteration(initialLlmMessages);
      } finally {
        abortControllerRef.current = null;
        setAbortController(null);
        setIsThinking(false);
        setTimeout(() => autoLayout(), 400);
      }
    }
  );

  // ── Send (user-triggered) ─────────────────────────────────────────────────

  // customMsg 非空时直接用（如"完成配置"按钮），否则读 inputValue（普通发送）
  const { runAsync: sendMessage, loading } = useRequest(async (customMsg?: string) => {
    const MAX_HISTORY_MESSAGES = 10;
    const history = messages
      .filter((m): m is TextMessage => m.kind === 'text')
      .slice(-MAX_HISTORY_MESSAGES)
      .map((m) => ({ role: m.role, content: m.content }));

    if (customMsg) {
      await runCopilotRequest(customMsg, history);
    } else {
      if (!inputValue.trim()) return;
      const userMsg = inputValue.trim();
      setInputValue('');
      await runCopilotRequest(userMsg, history);
    }
  });

  const handleStop = useCallback(() => {
    // 用 ref 而非 state，避免 React 异步批处理导致 state 未更新时 abort 失效
    const ctrl = abortControllerRef.current;
    if (ctrl) {
      ctrl.abort();
      abortControllerRef.current = null;
      setAbortController(null);
    }
  }, []);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (!loading && inputValue.trim()) sendMessage();
    }
  };

  // ── Render ────────────────────────────────────────────────────────────────

  /** 将 messages 分组：连续的 tool 消息合并为一组，text 消息各自独立 */
  const groupedMessages = React.useMemo(() => {
    const groups: Array<
      { kind: 'text'; msg: TextMessage } | { kind: 'tools'; msgs: ToolCallMessage[] }
    > = [];
    for (const msg of messages) {
      if (msg.kind === 'tool') {
        const last = groups[groups.length - 1];
        if (last?.kind === 'tools') {
          last.msgs.push(msg);
        } else {
          groups.push({ kind: 'tools', msgs: [msg] });
        }
      } else {
        groups.push({ kind: 'text', msg });
      }
    }
    return groups;
  }, [messages]);

  const renderTextMessage = (msg: TextMessage) => {
    if (msg.role === 'user') {
      return (
        <Flex key={msg.id} justifyContent="flex-end" mb={3}>
          <Box
            bg="primary.500"
            color="white"
            px={3}
            py={2}
            borderRadius="12px 12px 2px 12px"
            maxW="85%"
            fontSize="sm"
            whiteSpace="pre-wrap"
            wordBreak="break-word"
          >
            {msg.content}
          </Box>
        </Flex>
      );
    }

    return (
      <Flex key={msg.id} mb={3}>
        <Box
          w={6}
          h={6}
          borderRadius="50%"
          bg="primary.50"
          display="flex"
          alignItems="center"
          justifyContent="center"
          flexShrink={0}
          mr={2}
          mt={1}
        >
          <MyIcon name="optimizer" w={3.5} color="primary.500" />
        </Box>
        <Box flex={1} minW={0} fontSize="sm">
          <Markdown source={msg.content} />
        </Box>
      </Flex>
    );
  };

  return (
    <Flex direction="column" h="full" bg="white" overflow="hidden">
      {/* Title */}
      <Flex alignItems="center" px={4} pt={8} pb={2} flexShrink={0}>
        <MyIcon name="optimizer" w={4} color="primary.500" mr={2} />
        <Box fontWeight="bold" fontSize="sm" color="myGray.900" flex={1}>
          Vibe Workflow
        </Box>
        <IconButton
          size="sm"
          icon={<MyIcon name="common/backFill" w="14px" color="myGray.600" />}
          bg="myGray.100"
          _hover={{ bg: 'myGray.200' }}
          variant="grayBase"
          aria-label="close"
          onClick={onClose}
        />
      </Flex>

      {/* Model selector */}
      {modelList.length > 0 && (
        <Flex
          px={4}
          pb={3}
          borderBottom="1px solid"
          borderColor="myGray.100"
          flexShrink={0}
          alignItems="center"
          gap={2}
        >
          <Box flex={1} minW={0}>
            <AIModelSelector
              w="100%"
              value={selectedModel}
              list={modelList}
              onChange={setSelectedModel}
            />
          </Box>
          <IconButton
            size="sm"
            icon={<MyIcon name="common/clearLight" w="14px" color="myGray.600" />}
            bg="myGray.100"
            _hover={{ bg: 'myGray.200' }}
            variant="grayBase"
            aria-label="clear conversation"
            flexShrink={0}
            isDisabled={messages.length === 0}
            onClick={() => {
              setMessages([]);
              setPendingConfigs([]);
            }}
          />
        </Flex>
      )}

      {/* Messages */}
      <Box flex={1} overflowY="auto" px={4} py={3}>
        {messages.length === 0 && !loading && (
          <Box textAlign="center" color="myGray.400" mt={8} fontSize="sm">
            <MyIcon name="optimizer" w={10} color="myGray.200" mb={3} />
            <Box fontWeight="medium" mb={1} color="myGray.600">
              AI 工作流助手
            </Box>
            <Box>描述你想要的工作流，AI 将通过工具调用自主编排节点</Box>
          </Box>
        )}
        {groupedMessages.map((group, i) =>
          group.kind === 'text' ? (
            renderTextMessage(group.msg)
          ) : (
            <ToolCallGroup key={`tg-${i}`} tools={group.msgs} getNodes={getNodes} />
          )
        )}
        {loading && isThinking && (
          <Flex mb={3} alignItems="center">
            <Box
              w={6}
              h={6}
              borderRadius="50%"
              bg="primary.50"
              display="flex"
              alignItems="center"
              justifyContent="center"
              flexShrink={0}
              mr={2}
            >
              <MyIcon name="optimizer" w={3.5} color="primary.500" />
            </Box>
            <ThinkingDots />
          </Flex>
        )}
        <div ref={messagesEndRef} />
      </Box>

      {/* Pending config list */}
      {pendingConfigs.length > 0 && (
        <Box flexShrink={0} borderTop="1px solid" borderColor="orange.100" bg="orange.50">
          <Flex alignItems="center" px={4} pt={2} pb={1}>
            <MyIcon name="common/warnTriangle" w={3.5} color="orange.500" mr={1.5} />
            <Box fontSize="xs" fontWeight="bold" color="orange.700" flex={1}>
              待配置项 ({pendingConfigs.length})
            </Box>
          </Flex>
          <Box px={3} pb={2} maxH="160px" overflowY="auto">
            {pendingConfigs.map((item) => (
              <Flex
                key={`${item.nodeId}`}
                alignItems="center"
                py={1.5}
                px={2}
                mb={1}
                borderRadius="md"
                bg="white"
                border="1px solid"
                borderColor="orange.100"
                cursor="pointer"
                _hover={{ borderColor: 'orange.300', bg: 'orange.50' }}
                onClick={() => focusNode(item.nodeId)}
                gap={2}
              >
                <MyIcon name="common/rightArrowLight" w={3} color="orange.400" flexShrink={0} />
                <Box flex={1} minW={0}>
                  <Box fontSize="xs" fontWeight="medium" color="myGray.800" noOfLines={1}>
                    {item.nodeName}
                  </Box>
                  <Box fontSize="xs" color="myGray.500" noOfLines={1}>
                    {item.description}
                  </Box>
                </Box>
                <Box
                  flexShrink={0}
                  color="myGray.300"
                  _hover={{ color: 'myGray.500' }}
                  onClick={(e) => {
                    e.stopPropagation();
                    removePendingConfig(item.nodeId);
                  }}
                >
                  <MyIcon name="common/closeLight" w={3} />
                </Box>
              </Flex>
            ))}
          </Box>
          {/* Complete config button */}
          <Flex px={3} pb={3} pt={1}>
            <Box
              as="button"
              flex={1}
              py={1.5}
              borderRadius="md"
              bg="primary.500"
              color="white"
              fontSize="xs"
              fontWeight="medium"
              textAlign="center"
              cursor={loading ? 'not-allowed' : 'pointer'}
              opacity={loading ? 0.6 : 1}
              _hover={{ bg: loading ? 'primary.500' : 'primary.600' }}
              onClick={() => {
                if (loading) return;
                const completedNames = pendingConfigs.map((c) => `"${c.nodeName}"`).join('、');
                setPendingConfigs([]);
                const userMsg = `我已完成节点配置：${completedNames}。请继续验证工作流。`;
                sendMessage(userMsg);
              }}
            >
              完成配置
            </Box>
          </Flex>
        </Box>
      )}

      {/* Input */}
      <Box px={4} pb={4} pt={2} borderTop="1px solid" borderColor="myGray.100" flexShrink={0}>
        <Flex
          border="1px solid"
          borderColor="myGray.200"
          borderRadius="md"
          p={2}
          _focusWithin={{ borderColor: 'primary.500' }}
          alignItems="flex-end"
          gap={2}
        >
          <Textarea
            flex={1}
            placeholder="描述你想要的工作流，或让 AI 修改已有节点…"
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            onKeyDown={handleKeyDown}
            border="none"
            _focus={{ boxShadow: 'none' }}
            resize="none"
            minH="60px"
            maxH="120px"
            fontSize="sm"
            isDisabled={loading}
          />
          <IconButton
            icon={
              loading ? <MyIcon name="stop" w={4} /> : <MyIcon name="core/chat/sendLight" w={4} />
            }
            aria-label="send"
            size="sm"
            colorScheme={loading || inputValue.trim() ? 'primary' : 'gray'}
            variant={loading || inputValue.trim() ? 'solid' : 'ghost'}
            isDisabled={!loading && !inputValue.trim()}
            onClick={loading ? handleStop : () => sendMessage()}
            alignSelf="flex-end"
          />
        </Flex>
        <Box fontSize="xs" color="myGray.400" mt={1} textAlign="right">
          Enter 发送，Shift+Enter 换行
        </Box>
      </Box>
    </Flex>
  );
};

export default React.memo(CopilotPanel);
