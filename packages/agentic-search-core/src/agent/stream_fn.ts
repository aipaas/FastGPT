// src/agent/stream_fn.ts
// LLM call wrapper for pi-agent stream function.
// Uses LLMProvider.chat (non-streaming) because chatStream adapter drops
// delta.tool_calls from streaming responses.
//
// Returns a StreamResult object that satisfies pi's expectation of
// both AsyncIterable<AssistantMessageEvent> and .result() method.
import type { LLMProvider } from '../ports/llm';
import type { Logger } from '../ports/logger';
import { parseAllToolCalls } from '../utils/tool_call_parser';

// Minimal internal message types — not importing from pi to avoid union type issues
interface InternalTextContent {
  type: 'text';
  text: string;
}
interface InternalToolCallContent {
  type: 'toolCall';
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}
type InternalContent = InternalTextContent | InternalToolCallContent;

interface InternalAssistMsg {
  role: 'assistant';
  content: InternalContent[];
  stopReason?: string;
  errorMessage?: string;
}
interface InternalMsg {
  role: string;
  content: InternalContent[] | string;
  toolCallId?: string;
}

// ── StreamResult: async iterable + .result() for pi compatibility ─

type StreamEvent = { type: string; partial?: InternalAssistMsg; message?: InternalAssistMsg };

class StreamResult {
  private queue: StreamEvent[] = [];
  private waiting: Array<(v: IteratorResult<StreamEvent>) => void> = [];
  private _done = false;
  private _finalMessage: InternalAssistMsg | null = null;
  private _resultPromise: Promise<InternalAssistMsg>;
  private _resolveResult!: (v: InternalAssistMsg) => void;

  constructor() {
    this._resultPromise = new Promise((resolve) => {
      this._resolveResult = resolve;
    });
  }

  push(event: StreamEvent): void {
    if (this._done) return;
    // Track final message from 'start' event
    if (event.type === 'start' && event.partial) {
      this._finalMessage = event.partial;
    }
    // On 'done', mark complete and resolve result
    if (event.type === 'done' || event.type === 'error') {
      this._done = true;
      // pi expects event.message on 'done', event.error on 'error'
      this._resolveResult(this._finalMessage!);
    }
    const waiter = this.waiting.shift();
    if (waiter) {
      waiter({ value: event, done: false });
    } else {
      this.queue.push(event);
    }
  }

  // pi agent calls this after consuming all events
  async result(): Promise<InternalAssistMsg> {
    return this._resultPromise;
  }

  async *[Symbol.asyncIterator](): AsyncIterator<StreamEvent> {
    while (true) {
      if (this.queue.length > 0) {
        yield this.queue.shift()!;
      } else if (this._done) {
        return;
      } else {
        await new Promise<IteratorResult<StreamEvent>>((resolve) => this.waiting.push(resolve));
      }
    }
  }
}

// ── Message helpers ────────────────────────────────────

function extractText(c: InternalMsg['content']): string {
  if (typeof c === 'string') return c;
  return c
    .filter((x): x is InternalTextContent => x.type === 'text' && !!x.text)
    .map((x) => x.text)
    .join('\n');
}

// ── Main ───────────────────────────────────────────────

export interface StreamFnOptions {
  llm: LLMProvider;
  logger?: Logger;
  session?: {
    llmInputTokens: number;
    llmOutputTokens: number;
    /** When true, skip the LLM call and emit @done / @summary instead. */
    done?: boolean;
    /** When set, skip the LLM call and emit @done / @summary instead. */
    reflectionText?: string;
    /** If true, emit @done; otherwise @summary. */
    searchOnly?: boolean;
  };
}

export function createStreamFn(options: StreamFnOptions) {
  const { llm, logger, session } = options;

  return function (
    _model: unknown,
    ctx: {
      systemPrompt: string;
      messages: InternalMsg[];
      tools?: Array<{ name: string; description: string; parameters: Record<string, unknown> }>;
    },
    streamOpts: { temperature?: number; maxTokens?: number; signal?: AbortSignal; apiKey?: string }
  ): StreamResult {
    const stream = new StreamResult();

    // Fire async: do the LLM call and push events into the stream
    (async () => {
      logger?.debug(
        `[stream_fn] CALLED model=${(_model as any)?.id || '?'} msgCount=${ctx.messages.length} toolCount=${ctx.tools?.length || 0}`
      );
      // ctx.messages are already converted by pi's convertToLlm hook
      // (toolResult→tool, content arrays→strings). Use them directly instead of
      // running toLLMMessages which would drop 'tool'-role messages.
      const llmMessages = ctx.messages.map((m: any) => ({
        role: m.role,
        content: typeof m.content === 'string' ? m.content : extractText(m.content),
        ...(m.toolCallId ? { toolCallId: m.toolCallId } : {}),
        ...(m.toolCalls ? { toolCalls: m.toolCalls } : {})
      }));
      // If transformContext injected a system message replacement, use it instead of ctx.systemPrompt
      const hasSystemMsg = llmMessages.length > 0 && llmMessages[0].role === 'system';
      const fullMessages = hasSystemMsg
        ? llmMessages
        : [{ role: 'system' as const, content: ctx.systemPrompt }, ...llmMessages];

      // toolsDef 序列化要点：
      // 1. JSON.parse(JSON.stringify(...)) 清洗掉 TypeBox 的 symbol key 和 undefined 字段，
      //    得到纯 JSON Schema 对象（避免 LLM 网关序列化边界条件问题）
      // 2. 显式补 required: [] —— TypeBox Optional 不生成 required 字段，JSON.stringify 后丢失，
      //    deepseek-v4-pro 网关严格要求 required 字段必须存在且是 array，缺失时报
      //    "Invalid schema for function 'X': null is not of type array" 400 错误
      //    （报错中的 function 名是 tools 数组中第一个被验证失败的，不一定是真实有问题的那个）
      const toolsDef = ctx.tools?.map((t) => {
        const cleanParams = JSON.parse(JSON.stringify(t.parameters ?? { type: 'object' }));
        if (!Array.isArray(cleanParams.required)) cleanParams.required = [];
        return {
          type: 'function' as const,
          function: { name: t.name, description: t.description, parameters: cleanParams }
        };
      });

      try {
        // ── STOP bypass: reflection says STOP OR session already done ──
        // When reflectionText contains STOP or session.done is true, skip the LLM
        // call entirely — otherwise the agent may call @search/@assess despite the
        // STOP directive injected into the system prompt, wasting a full LLM round.
        const stopText: string = (session as any)?.reflectionText || '';
        const alreadyDone: boolean = !!(session as any)?.done;
        if ((stopText.includes('STOP') || alreadyDone) && toolsDef?.length) {
          const doneTool = (session as any)?.searchOnly ? 'done' : 'summary';
          if (toolsDef.some((t) => t.function.name === doneTool)) {
            logger?.info(
              `[stream_fn] STOP bypass: ${alreadyDone ? 'session.done' : 'reflection STOP'} → skipping LLM, emitting @${doneTool}`
            );
            const toolCall: InternalToolCallContent = {
              type: 'toolCall',
              id: `stop_bypass_${Date.now()}`,
              name: doneTool,
              arguments: {}
            };
            const msg: InternalAssistMsg = {
              role: 'assistant',
              content: [toolCall],
              stopReason: 'tool_use'
            };
            stream.push({ type: 'start', partial: msg });
            stream.push({ type: 'done', message: msg });
            return;
          }
        }

        const _t0 = Date.now();
        const _debugReasoning = process.env.AGENTIC_DEBUG_REASONING === '1';
        const _chatOpts: any = {
          temperature: (streamOpts.temperature as number) ?? 0.1,
          maxTokens: (streamOpts.maxTokens as number) ?? 8192,
          ...(toolsDef?.length ? { tools: toolsDef } : {})
        };
        if (_debugReasoning) {
          _chatOpts.enableThinking = true;
          _chatOpts.extra = {
            enable_thinking: true,
            chat_template_kwargs: { enable_thinking: true },
            thinking: { type: 'enabled' }
          };
        }
        const chatResult = await llm.chat(
          fullMessages as Parameters<typeof llm.chat>[0],
          _chatOpts
        );
        const _elapsed = Date.now() - _t0;
        const _tcNames =
          chatResult.toolCalls
            ?.map((tc) => `${tc.function.name}(${tc.function.arguments?.slice(0, 80) || ''})`)
            .join('|') || '';
        logger?.debug(
          `[stream_fn] event=llm_done elapsed=${_elapsed}ms finishReason=${chatResult.finishReason} hasTC=${!!chatResult.toolCalls?.length} tcCount=${chatResult.toolCalls?.length || 0} textLen=${chatResult.content?.length || 0} outTokens=${chatResult.usage?.outputTokens || 0} inTokens=${chatResult.usage?.inputTokens || 0} reasoningLen=${(chatResult as any).reasoning?.length || 0} tc=[${_tcNames}]`
        );
        if (_debugReasoning && (chatResult as any).reasoning) {
          logger?.debug(
            `[stream_fn] event=reasoning_dump reasoning="""${(chatResult as any).reasoning}"""`
          );
        }
        if (_debugReasoning && chatResult.content) {
          logger?.debug(`[stream_fn] event=content_dump content="""${chatResult.content}"""`);
        }
        // Accumulate LLM token usage
        if (session && chatResult.usage) {
          session.llmInputTokens += chatResult.usage.inputTokens || 0;
          session.llmOutputTokens += chatResult.usage.outputTokens || 0;
        }

        logger?.debug(
          `[stream_fn] chat done: contentLen=${chatResult.content?.length || 0} nativeTC=${chatResult.toolCalls?.length || 0} finishReason=${chatResult.finishReason || 'N/A'} text_preview="${(chatResult.content || '').slice(0, 200)}"`
        );

        // Priority 1: Native tool calls
        if (chatResult.toolCalls?.length) {
          logger?.debug(
            `[stream_fn] using native tool calls: ${chatResult.toolCalls.map((tc) => tc.function.name).join(',')}`
          );
          const toolCalls: InternalToolCallContent[] = chatResult.toolCalls.map((tc) => ({
            type: 'toolCall',
            id: tc.id,
            name: tc.function.name,
            arguments: (() => {
              try {
                return JSON.parse(tc.function.arguments);
              } catch {
                return {};
              }
            })()
          }));
          const msg: InternalAssistMsg = {
            role: 'assistant',
            content: toolCalls,
            stopReason: 'tool_use'
          };
          stream.push({ type: 'start', partial: msg });
          stream.push({ type: 'done', message: msg });
          return;
        }

        // Priority 2: Text fallback (parseAllToolCalls)
        const content = chatResult.content || '';
        const parsed = parseAllToolCalls(content);
        if (parsed.length > 0) {
          logger?.debug(
            `[stream_fn] text fallback: parsed ${parsed.length} tool calls: ${parsed.map((p) => p.name).join(',')}`
          );
          const toolCalls: InternalToolCallContent[] = parsed.map((p, i) => ({
            type: 'toolCall',
            id: `text_fallback_${Date.now()}_${i}`,
            name: p.name,
            arguments: p.args
          }));
          const msg: InternalAssistMsg = {
            role: 'assistant',
            content: toolCalls,
            stopReason: 'tool_use'
          };
          stream.push({ type: 'start', partial: msg });
          stream.push({ type: 'done', message: msg });
          return;
        }

        // Priority 3: Plain text
        logger?.debug(`[stream_fn] plain text response, no tool calls`);
        if (content) {
          stream.push({
            type: 'start',
            partial: {
              role: 'assistant',
              content: [{ type: 'text', text: content }] // full content for _finalMessage
            }
          });
        }
        const endMsg: InternalAssistMsg = {
          role: 'assistant',
          content: content ? [{ type: 'text', text: content }] : [],
          stopReason: 'end_turn'
        };
        stream.push({ type: 'done', message: endMsg });
      } catch (e) {
        logger?.error(
          `[stream_fn] error: ${e instanceof Error ? e.message : String(e)} stack: ${e instanceof Error ? e.stack?.slice(0, 200) : 'N/A'}`
        );
        const errMsg: InternalAssistMsg = {
          role: 'assistant',
          content: [{ type: 'text', text: '' }],
          stopReason: 'error',
          errorMessage: e instanceof Error ? e.message : String(e)
        };
        stream.push({ type: 'start', partial: errMsg });
        stream.push({ type: 'done', message: errMsg });
      }
    })();

    return stream;
  };
}
