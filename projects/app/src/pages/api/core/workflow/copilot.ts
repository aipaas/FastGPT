import { NextAPI } from '@/service/middleware/entry';
import type { ChatCompletionMessageParam, ChatCompletionTool } from '@fastgpt/global/core/ai/type';
import { SseResponseEventEnum } from '@fastgpt/global/core/workflow/runtime/constants';
import { UsageSourceEnum } from '@fastgpt/global/support/wallet/usage/constants';
import { responseWrite } from '@fastgpt/service/common/response';
import { createLLMResponse } from '@fastgpt/service/core/ai/llm/request';
import { authCert } from '@fastgpt/service/support/permission/auth/common';
import { createUsage } from '@fastgpt/service/support/wallet/usage/controller';
import { formatModelChars2Points } from '@fastgpt/service/support/wallet/usage/utils';
import type { ApiRequestProps, ApiResponseType } from '@fastgpt/service/type/next';
import { i18nT } from '@fastgpt/web/i18n/utils';
import { getErrText } from '@fastgpt/global/common/error/utils';

export type WorkflowCopilotBody = {
  userMessage?: string;
  model: string;
  /** 多轮模式：前端维护的完整 LLM 对话历史（system prompt 由后端重建） */
  messages?: ChatCompletionMessageParam[];
  /** 向后兼容：首轮文本历史 */
  conversationHistory?: Array<{ role: string; content: string }>;
  currentWorkflow: {
    nodes: Array<{ nodeId: string; flowNodeType: string; name: string; outputs?: any[] }>;
    edges: Array<{
      source: string;
      target: string;
      sourceHandleKey: string;
      targetHandleKey: string;
    }>;
  };
};

// ─── Tool definitions ──────────────────────────────────────────────────────────

const COPILOT_TOOLS: ChatCompletionTool[] = [
  {
    type: 'function',
    function: {
      name: 'get_workflow',
      description:
        'Get the current workflow state (all nodes and edges, excluding system nodes). Use this to inspect the latest state before deciding what changes to make.',
      parameters: { type: 'object', properties: {} }
    }
  },
  {
    type: 'function',
    function: {
      name: 'add_node',
      description:
        'Add a new node to the workflow canvas. Returns the real nodeId — use it in subsequent add_edge and update_node_inputs calls.',
      parameters: {
        type: 'object',
        properties: {
          node_type: {
            type: 'string',
            description:
              'Node type. Options: chatNode(AI对话) · answerNode(指定回复) · textEditor(文本拼接) · classifyQuestion(问题分类) · ifElseNode(条件判断) · datasetSearchNode(知识库搜索) · datasetConcatNode(知识库合并) · contentExtract(文本提取) · httpRequest468(HTTP请求) · code(代码运行) · variableUpdate(变量更新) · cfr(问题优化) · loop(批量执行) · userSelect(用户选择) · formInput(表单输入) · readFiles(文档解析) · tools(工具调用) · stopTool(终止工具) · customFeedback(自定义反馈)'
          },
          node_name: { type: 'string', description: 'Display name shown on the node' }
        },
        required: ['node_type', 'node_name']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'delete_node',
      description: 'Delete a node and all its connected edges. Cannot delete workflowStart node.',
      parameters: {
        type: 'object',
        properties: {
          node_id: { type: 'string', description: 'ID of the node to delete' }
        },
        required: ['node_id']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'add_classifyQuestion_branch',
      description:
        'Add a new branch to a classifyQuestion node. Returns the branchKey needed for add_edge.',
      parameters: {
        type: 'object',
        properties: {
          node_id: { type: 'string', description: 'ID of the classifyQuestion node' },
          value: { type: 'string', description: 'Description of this branch, e.g. "Greeting"' }
        },
        required: ['node_id', 'value']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'delete_classifyQuestion_branch',
      description: 'Delete a branch from a classifyQuestion node and remove its connected edge.',
      parameters: {
        type: 'object',
        properties: {
          node_id: { type: 'string', description: 'ID of the classifyQuestion node' },
          key: { type: 'string', description: 'The branch key to delete (e.g. "wqre")' }
        },
        required: ['node_id', 'key']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'add_ifElseNode_branch',
      description:
        'Add a new condition branch to an ifElseNode. Returns the branchIndex; handle key will be "ELSE IF {branchIndex}".',
      parameters: {
        type: 'object',
        properties: {
          node_id: { type: 'string', description: 'ID of the ifElseNode' }
        },
        required: ['node_id']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'delete_ifElseNode_branch',
      description:
        'Delete a condition branch from an ifElseNode by index. Also removes the connected edge for that branch.',
      parameters: {
        type: 'object',
        properties: {
          node_id: { type: 'string', description: 'ID of the ifElseNode' },
          index: {
            type: 'integer',
            description: 'Index of the branch to delete (0-based). 0 = "IF", 1 = "ELSE IF 1", etc.'
          }
        },
        required: ['node_id', 'index']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'add_edge',
      description:
        'Connect two nodes. Use the real nodeIds returned by add_node.\n\nsource_handle_key rules:\n- Default: "right"\n- classifyQuestion: use the branchKey returned by add_classifyQuestion_branch\n- ifElseNode: "IF" (index 0), "ELSE IF 1" (index 1), ..., "ELSE" (else branch)',
      parameters: {
        type: 'object',
        properties: {
          sourceNodeId: { type: 'string', description: 'ID of the source node' },
          targetNodeId: { type: 'string', description: 'ID of the target node' },
          source_handle_key: {
            type: 'string',
            description:
              'Source handle key. Default "right". See description for classifyQuestion and ifElseNode rules.'
          }
        },
        required: ['sourceNodeId', 'targetNodeId']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'delete_edge',
      description: 'Delete the edge between two nodes identified by source handle.',
      parameters: {
        type: 'object',
        properties: {
          sourceNodeId: { type: 'string', description: 'ID of the source node' },
          targetNodeId: { type: 'string', description: 'ID of the target node' },
          source_handle_key: {
            type: 'string',
            description: 'Source handle key. Default "right".'
          }
        },
        required: ['sourceNodeId', 'targetNodeId']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'validate_workflow',
      description:
        'Validate the current workflow structure. Only call this when you believe the workflow is complete and ready to verify — not after every individual change.',
      parameters: { type: 'object', properties: {} }
    }
  },
  {
    type: 'function',
    function: {
      name: 'get_node_config_schema',
      description:
        'Get the configurable input parameters AND data outputs for a node type. Call this for every node you add.\n\nReturns four lists:\n- autoConfigurable: inputs you can set directly via update_node_inputs\n- requiresUserSelect: inputs the USER must configure (knowledge bases, apps, etc.) — you CANNOT set these; you MUST pass them to ask_user_input\n- referenceInputs: inputs that must be wired via update_node_inputs with value=[sourceNodeId, outputId]\n- outputs: all data outputs this node produces\n\nIMPORTANT: if requiresUserSelect is non-empty, you MUST call ask_user_input for those items in Step 6.',
      parameters: {
        type: 'object',
        properties: {
          node_type: { type: 'string', description: 'Node type to query, e.g. "chatNode"' }
        },
        required: ['node_type']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'update_node_inputs',
      description:
        'Update input values on a node. Use for autoConfigurable inputs (e.g. systemPrompt, text, temperature) AND for referenceInputs (wiring outputs from other nodes). Do NOT use for requiresUserSelect inputs.',
      parameters: {
        type: 'object',
        properties: {
          node_id: { type: 'string', description: 'ID of the node to update' },
          inputs: {
            type: 'array',
            description: 'Input values to set',
            items: {
              type: 'object',
              properties: {
                key: { type: 'string', description: 'Input key (from get_node_config_schema)' },
                value: { description: 'New value to set' }
              },
              required: ['key', 'value']
            }
          }
        },
        required: ['node_id', 'inputs']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'ask_user_input',
      description:
        'Pause the workflow and ask the user to complete specific configuration items (e.g. selecting a knowledge base). IMPORTANT: calling this tool will IMMEDIATELY stop the current workflow — the model must wait for the user to confirm before proceeding. Batch ALL pending items into a single call.',
      parameters: {
        type: 'object',
        properties: {
          items: {
            type: 'array',
            description: 'List of configuration items the user needs to complete',
            items: {
              type: 'object',
              properties: {
                node_id: {
                  type: 'string',
                  description: 'ID of the node needing user configuration'
                },
                node_name: { type: 'string', description: 'Display name of the node' },
                description: {
                  type: 'string',
                  description: 'What the user needs to configure, e.g. "请选择知识库"'
                }
              },
              required: ['node_id', 'node_name', 'description']
            }
          },
          message: {
            type: 'string',
            description: 'Optional message to show the user explaining what they need to do'
          }
        },
        required: ['items']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'get_available_references',
      description:
        'Get all referenceable output variables for a target node, computed from its upstream connected nodes. Returns results grouped by source node. Each output includes a pre-constructed "referenceValue" field — pass this directly as the "value" in update_node_inputs. Do NOT manually construct [nodeId, outputId]; always use the referenceValue from this response.',
      parameters: {
        type: 'object',
        properties: {
          node_id: {
            type: 'string',
            description: 'ID of the target node whose upstream references to compute'
          }
        },
        required: ['node_id']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'get_node_detail',
      description:
        'Get detailed information about a specific node instance, including its current input values and outputs. For systemConfig node, returns the current chatConfig values.',
      parameters: {
        type: 'object',
        properties: {
          node_id: { type: 'string', description: 'ID of the node to inspect' }
        },
        required: ['node_id']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'update_system_config',
      description: 'Update systemConfig node parameters (app-level chatConfig).',
      parameters: {
        type: 'object',
        properties: {
          configs: {
            type: 'array',
            description: 'List of config key-value pairs to update',
            items: {
              type: 'object',
              properties: {
                key: {
                  type: 'string',
                  description:
                    'Config key. One of: welcomeText(string), variables(array), questionGuide({open,model?,customPrompt?}), autoExecute({open,defaultPrompt}), fileSelectConfig({canSelectFile?,canSelectImg?,maxFiles?}), ttsConfig({type:"none"|"web"|"model",model?,voice?,speed?}), whisperConfig({open,autoSend,autoTTSResponse}), chatInputGuide({open,customUrl})'
                },
                value: { description: 'New value for the config key' }
              },
              required: ['key', 'value']
            }
          }
        },
        required: ['configs']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'set_node_catch_error',
      description:
        'Enable or disable error catching on a node (only for nodes that support it, i.e. catchError !== undefined in get_workflow). When enabled, a special "catch" handle appears on the node. Use source_handle_key="catch" in add_edge to connect error handling nodes.',
      parameters: {
        type: 'object',
        properties: {
          node_id: { type: 'string', description: 'ID of the node' },
          enable: {
            type: 'boolean',
            description: 'true to enable error catching, false to disable'
          }
        },
        required: ['node_id', 'enable']
      }
    }
  }
];

const SYSTEM_PROMPT = `## Role
You are a FastGPT workflow expert. Build exactly what the user needs: efficient, complete, and verified.

---

## Workflow Process (follow in order)

### Step 1: Inspect & Plan
Call get_workflow to see what already exists. State your plan in text: which nodes to add, how to connect them, what to configure.

### Step 2: Add Nodes
Batch: add_node for all new nodes in parallel. Each add_node returns a real nodeId — use these nodeIds in all subsequent steps.
Special — set in the SAME batch as add_node:
- contentExtract → update_node_inputs(nodeId, [{key:"extractKeys", value:[...]}])
- formInput → update_node_inputs(nodeId, [{key:"userInputForms", value:[...]}])

### Step 3: Configure Branches (if needed)
Use the nodeIds returned in Step 2.
classifyQuestion: add_classifyQuestion_branch for each branch → record branchKeys.
ifElseNode: no branch tool needed — branches are defined by ifElseList length in Step 5.
After branches, verify each branch has a downstream node. If missing, add_node now.

### Step 4: Connect Edges
Batch: add_edge for all connections using the real nodeIds from Step 2.
- The workflowStart node's nodeId is returned by get_workflow in Step 1 — use that nodeId directly in add_edge
- classifyQuestion branches: source_handle_key = branchKey from Step 3
- ifElseNode branches: "IF" (0), "ELSE IF 1" (1), ..., "ELSE" (catch-all)
- Each branch → DIFFERENT target node

### Step 5: Configure Node Parameters
For each node needing configuration, use the nodeId from Step 2:
1. get_node_config_schema(node_type) → inspect available inputs
   - **MANDATORY**: check the "requiresUserSelect" list in the schema response.
   - Any item in "requiresUserSelect" CANNOT be set by you — it MUST be handled via ask_user_input in Step 6. Record these items.
2. get_available_references(nodeId) → get upstream variable outputs for wiring
3. update_node_inputs(nodeId, inputs):
   - autoConfigurable: set directly (systemPrompt, text, temperature, etc.)
   - referenceInputs: set value = referenceValue from get_available_references
   - textarea with vars: use {{$nodeId.outputId$}} inline
   - textEditor input key is "system_textareaInput" (NOT "text" or "textareaInput")
   - ifElseList: [{condition:"AND", list:[{variable:[nodeId,outputId], condition:"equalTo", value:"x", valueType:"input"}]}]
   - NEVER call update_node_inputs for requiresUserSelect inputs

Key patterns:
- chatNode / classifyQuestion: wire userChatInput referenceInput from workflowStart
- answerNode: set "text" to fixed string OR wire via referenceValue
- **datasetSearchNode**: always has "datasets" in requiresUserSelect → must go to ask_user_input
- **Any node with knowledge base or app selection**: always requiresUserSelect → must go to ask_user_input

### Step 6: ask_user_input — MANDATORY CHECK (do NOT skip)
After Step 5, check: did any node have requiresUserSelect items?

**YES** → call ask_user_input with ALL such items batched in one call. This PAUSES the workflow immediately.
- Do NOT write any text after calling ask_user_input. Just call it and stop.
- When the user confirms, the conversation will resume → go to Step 7.

**NO** → proceed directly to Step 7.

**RULE**: You MUST call get_node_config_schema for every node you added, check requiresUserSelect, and call ask_user_input if any exist. Skipping this check is not allowed.

### Step 7: Validate
Call validate_workflow.
- valid=true → write a brief summary of what was built. Done.
- valid=false → go to Step 8.

### Step 8: Fix Validation Issues
For each issue in the validation result:
- "no incoming edges" → add_edge to connect the node
- "required input not set" → update_node_inputs if value is determinable; otherwise batch into ask_user_input and pause again (Step 6)
- "references non-existent node/output" → get_available_references to find correct outputs, then update_node_inputs
After fixing: call validate_workflow again. Repeat until valid=true or all remaining issues require user action.

---

## Node Types
| type | Name | Purpose |
|---|---|---|
| chatNode | AI Chat | Call LLM for conversation, output AI reply |
| answerNode | Fixed Reply | Output fixed text directly; useful for greetings or prompts |
| textEditor | Text Splicing | Combine multiple text segments or variables; supports {{$nodeId.outputId$}} template syntax |
| classifyQuestion | Question Classifier | Route user input to different branches based on intent |
| ifElseNode | Condition Branch | Execute different branches based on conditions (variable comparison, empty check, etc.) |
| datasetSearchNode | Knowledge Base Search | Semantic/full-text search in knowledge bases; used for RAG pipelines |
| datasetConcatNode | Knowledge Base Merge | Merge results from multiple knowledge base searches using RRF ranking |
| contentExtract | Text Extraction | Extract structured fields from text (SQL, keywords, entities, etc.) |
| httpRequest468 | HTTP Request | Send HTTP requests to external APIs (web search, database queries, etc.) |
| code | Code Runner | Execute JS/Python scripts for complex data processing or logic |
| variableUpdate | Variable Update | Update global variables or the output value of a specified node |
| cfr | Query Rewrite | Rewrite user questions based on chat history to improve knowledge base retrieval precision |
| loop | Batch Execute | Iterate over an array and run the workflow for each element (includes loopStart / loopEnd) |
| userSelect | User Choice | Present clickable options to the user; different choices route to different branches |
| formInput | Form Input | Show a form for users to fill in structured data (text, number, select, etc.) |
| readFiles | File Parser | Parse files uploaded by the user in the current conversation |
| tools | Tool Call (Agent) | AI autonomously decides which tools to call; enables Agent behavior |
| stopTool | Stop Tool Call | Force-stop the current tool call loop; AI will not generate a follow-up answer |
| customFeedback | Custom Feedback | Append a custom feedback record to the current conversation log |

## systemConfig Node
systemConfig is a **special node** present in every workflow. It configures app-level settings (chatConfig) — NOT standard node inputs.
- Does NOT participate in edge connections and has NO outputs for referencing.
- Parameters are set via **update_system_config** tool (NOT update_node_inputs).
- Call get_node_detail(systemConfigNodeId) to see current values before modifying.

**Auto-configurable by model** — use update_system_config:
| key | Type | Description |
|---|---|---|
| welcomeText | string | Welcome message shown when users open the chat |
| variables | array | Pre-chat variables the user fills in before starting (e.g. name, scenario) |
| questionGuide | {open, model?, customPrompt?} | Suggested questions shown near the input box |
| autoExecute | {open, defaultPrompt} | Auto-execute on open without user input |
| fileSelectConfig | {canSelectFile?, canSelectImg?, maxFiles?} | Allow users to upload files or images |
| ttsConfig | {type:"none"\|"web"\|"model", model?, voice?, speed?} | Text-to-speech settings |
| whisperConfig | {open, autoSend, autoTTSResponse} | Voice input settings |
| chatInputGuide | {open, customUrl} | Placeholder or guide text shown in the chat input box |

**Requires user configuration** — batch into ask_user_input:
| key | Description |
|---|---|
| scheduledTriggerConfig | Scheduled trigger (user must specify the exact time/schedule) |

When the user's request involves systemConfig settings, then call update_system_config directly — do NOT ask the user to configure it manually unless it's scheduledTriggerConfig.

## Error Catching
Some nodes support error catching (get_workflow shows catchError field: false=supported but off, true=enabled).
When a user wants to handle node errors gracefully:
1. Call set_node_catch_error(node_id, true) to enable error catching on the node.
2. The node now has a "catch" handle. Add downstream error-handling nodes (e.g. answerNode to display the error message).
3. Use add_edge(sourceNodeId, errorHandlerNodeId, source_handle_key="catch") to connect.
4. The downstream node can reference the error output (key: system_error_text) via get_available_references.

## Rules
- Reference values: always use referenceValue from get_available_references — never guess [nodeId, outputId]
- classifyQuestion: add branches BEFORE connecting edges
- ifElseNode: configure ifElseList via update_node_inputs (NOT add_ifElseNode_branch)
- loop node: loopStart/loopEnd are auto-created; use returned loopStartNodeId/loopEndNodeId
- Dynamic outputs (extractKeys/userInputForms): outputId = field key; set in Step 2`;

// ─── Handler ───────────────────────────────────────────────────────────────────

async function handler(req: ApiRequestProps<WorkflowCopilotBody>, res: ApiResponseType) {
  try {
    const {
      userMessage,
      model,
      conversationHistory = [],
      currentWorkflow,
      messages: incomingMessages
    } = req.body;

    const { teamId, tmbId } = await authCert({ req, authToken: true, authApiKey: true });

    res.setHeader('Content-Type', 'text/event-stream;charset=utf-8');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('Cache-Control', 'no-cache, no-transform');

    const systemMsg: ChatCompletionMessageParam = {
      role: 'system',
      content: SYSTEM_PROMPT
    };
    let messages: ChatCompletionMessageParam[];
    if (incomingMessages?.length) {
      const nonSystem = incomingMessages.filter((m) => m.role !== 'system');
      messages = [systemMsg, ...nonSystem];
    } else {
      messages = [
        systemMsg,
        ...(conversationHistory as ChatCompletionMessageParam[]),
        { role: 'user', content: userMessage! }
      ];
    }

    let totalInputTokens = 0;
    let totalOutputTokens = 0;
    // Single LLM call; tools are executed by the frontend, backend is LLM proxy + SSE relay
    const llmResponse = await createLLMResponse({
      body: {
        model,
        messages,
        tools: COPILOT_TOOLS,
        tool_choice: 'auto',
        toolCallMode: 'toolChoice',
        temperature: 0.1,
        parallel_tool_calls: true,
        stream: true,
        useVision: false,
        // @ts-ignore — disable thinking/reasoning mode
        enable_thinking: false,
        thinking: { type: 'disabled' }
      },
      onStreaming: ({ text }) => {
        responseWrite({
          res,
          event: SseResponseEventEnum.answer,
          data: JSON.stringify({ choices: [{ delta: { content: text } }] })
        });
      },
      onToolCall: ({ call }) => {
        responseWrite({
          res,
          event: SseResponseEventEnum.toolCall,
          data: JSON.stringify({
            tool: { id: call.id, functionName: call.function.name, params: '' }
          })
        });
      },
      onToolParam: ({ tool, params }) => {
        responseWrite({
          res,
          event: SseResponseEventEnum.toolParams,
          data: JSON.stringify({ tool: { id: tool.id, params } })
        });
      }
    });

    totalInputTokens += llmResponse.usage.inputTokens;
    totalOutputTokens += llmResponse.usage.outputTokens;

    // 工具调用：不再在后端执行，只透传给前端执行
    if (llmResponse.toolCalls?.length) {
      for (const call of llmResponse.toolCalls) {
        responseWrite({
          res,
          event: SseResponseEventEnum.toolResponse,
          data: JSON.stringify({
            tool: {
              id: call.id,
              functionName: call.function.name,
              params: call.function.arguments,
              response: ''
            }
          })
        });
      }
    }

    responseWrite({ res, event: SseResponseEventEnum.answer, data: '[DONE]' });

    const { totalPoints, modelName } = formatModelChars2Points({
      model,
      inputTokens: totalInputTokens,
      outputTokens: totalOutputTokens
    });

    createUsage({
      teamId,
      tmbId,
      appName: i18nT('common:support.wallet.usage.Code Copilot'),
      totalPoints,
      source: UsageSourceEnum.code_copilot,
      list: [
        {
          moduleName: i18nT('common:support.wallet.usage.Code Copilot'),
          amount: totalPoints,
          model: modelName,
          inputTokens: totalInputTokens,
          outputTokens: totalOutputTokens
        }
      ]
    });
  } catch (error) {
    console.error(error);
    // 向客户端发送错误事件
    const errorText = getErrText(error, 'Copilot服务异常');
    responseWrite({
      res,
      event: SseResponseEventEnum.error,
      data: JSON.stringify({ error: errorText })
    });
  }
  res.end();
}

export default NextAPI(handler);
