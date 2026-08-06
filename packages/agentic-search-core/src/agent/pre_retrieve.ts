// src/agent/pre_retrieve.ts
// Pre-classifier KB sample retrieval: fetch top-K raw chunks (no rerank) using
// session.question, then inject them into classifier + roleplay prompts as
// GROUND TRUTH for domain inference. Avoids classifier hallucinating vendors
// in analysis that the KB does not actually contain.
//
// Serial flow (v3, chunks → classifier + roleplay):
//   standardize(50ms) → preRetrieve(300ms) → classify(700ms) → roleplayRefine(700ms) → executePlan
//
// Pre-retrieval uses HTTP retrieve (mixedRecall, enableRerank=false), NOT an
// LLM call. Failure / disabled → returns [] (classifier falls back to
// internalized knowledge).
//
// Env: AGENTIC_USE_PRERETRIEVE_DOMAIN=true  enable (default: disabled)
//
// See .claude/design/agentic_search_preretrieve_dynamic_domain_design.md

import type { ChunkItem } from '../types/chunk';
import type { RequestSession } from './session';
import type { SkillBundle } from './skills';

export interface PreRetrieveOptions {
  /** Number of top-scoring chunks to keep (default 5). */
  topK?: number;
  /** Retrieve limit passed to RetrieveSkill (default 10). */
  retrieveLimit?: number;
  /** Search mode (default 'mixedRecall'). */
  searchMode?: 'embedding' | 'fullTextRecall' | 'mixedRecall';
}

/**
 * Fetch top-K raw chunks (no rerank) for the user's question.
 *
 * Chunks are returned in retrieval-score order (highest first). Caller stores
 * them on `session.preRetrievalChunks` and passes them to classifier + roleplay
 * prompt builders.
 *
 * Failure / disabled → returns []. Never throws.
 */
export async function preRetrieve(
  session: RequestSession,
  skills: SkillBundle,
  options?: Partial<PreRetrieveOptions>
): Promise<ChunkItem[]> {
  if (process.env.AGENTIC_USE_PRERETRIEVE_DOMAIN !== 'true') return [];
  if (!session.question || session.question.trim().length === 0) return [];

  const topK = options?.topK ?? 5;
  const retrieveLimit = options?.retrieveLimit ?? 10;
  const searchMode = options?.searchMode ?? 'mixedRecall';

  const datasetIds = session.getActiveDatasetIds(session.datasetIds);
  if (datasetIds.length === 0) {
    session.logger?.warn('[preRetrieve] no active datasetIds, skip');
    return [];
  }

  const _t0 = Date.now();
  try {
    const result = await skills.retrieveSkill.execute({
      context: null as never,
      queries: [session.question],
      datasetIds,
      limit: retrieveLimit,
      searchMode,
      enableRerank: false,
      rerankMethod: 'question'
    } as any);
    if (!result.success || !result.data) {
      session.logger?.warn(
        `[preRetrieve] retrieveSkill unsuccessful: ${result.error ?? 'unknown'}`
      );
      return [];
    }
    const data = result.data as { chunks: ChunkItem[] };
    const chunks = (data.chunks || []).slice(0, topK);
    const _elapsed = Date.now() - _t0;
    session.logger?.info(
      `[preRetrieve] query="${session.question.slice(0, 60)}" retrieved=${chunks.length} chunks elapsed=${_elapsed}ms`
    );
    return chunks;
  } catch (e) {
    session.logger?.warn(
      `[preRetrieve] failed (skip): ${e instanceof Error ? e.message : String(e)}`
    );
    return [];
  }
}
