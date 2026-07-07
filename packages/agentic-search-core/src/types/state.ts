// src/types/state.ts
// Type definitions — PlanStep, NodeRecord (kept for interface compatibility).
// LangGraph Annotation removed; pi migration uses RequestSession instead.

import type { ChunkItem } from './chunk';
import type { LLMMessage, ToolCall } from './message';

export interface PlanStep {
  step: number;
  strategy: string;
  queries: string[];
  parallel?: boolean;
  depends_on?: number | null;
  note?: string;
  executed?: boolean;
  failed?: boolean;
}

export interface NodeRecord {
  node: string;
  toolCalls: string[];
  reflectionLabel?: string;
  reflectionReason?: string;
  confidence?: number;
  citedIds?: string[];
  llmCalls?: number;
  searchCount?: number;
  chunksTotal?: number;
}

// Legacy state type (for interface compatibility with old consumers)
export interface AgenticRAGStateType {
  question?: string;
  datasetIds?: string[];
  chatHistory?: LLMMessage[];
  priorContext?: string;
  initialLanguageStats?: Record<string, number> | null;
  languageTrackerConfig?: { defaultLang: string; userLang: string; confidence: string } | null;
  messages?: LLMMessage[];
  pendingToolCalls?: ToolCall[];
  allChunks?: ChunkItem[];
  searchQueries?: string[];
  rewriteQueries?: string[];
  lastSearchOverlap?: number;
  compareObjects?: string[];
  discoveredDimensions?: string[];
  dimensionCoverage?: Record<string, { searched?: boolean; saturated?: boolean }>;
  answer?: string;
  citedIds?: string[];
  confidence?: number;
  reflectionLabel?: string;
  reflectionReason?: string;
  refuse?: boolean;
  playbook?: string;
  analysis?: string;
  reason?: string;
  toolCallCount?: number;
  searchCount?: number;
  iterationCount?: number;
  embeddingTokens?: number;
  rerankInputTokens?: number;
  llmInputTokens?: number;
  llmOutputTokens?: number;
  executionPath?: string[];
  nodeHist?: NodeRecord[];
  pendingPlan?: PlanStep[];
  findings?: string[];
  lacks?: string[];
  keyChunkAnnotations?: Record<string, string | null>;
  prevLacksSet?: string;
  done?: boolean;
  error?: string;
  selectedChunks?: ChunkItem[];
  originalQuestion?: string;
  startTime?: number;
  ttftMs?: number;
  [key: string]: unknown;
}

export type AgenticRAGUpdateType = Partial<AgenticRAGStateType>;
