import { createBuiltInProviders } from './src/adapters/builtIn/index';
import { createLogger, LogLevel } from './src/ports/logger';
import { RERANKER_SUB_QUERY_PROMPT } from './src/prompts/atomic/chunk_selector_prompts';

async function main() {
  const logger = createLogger({ level: LogLevel.WARN, prefix: 'test' });
  const providers = createBuiltInProviders({
    logger,
    llm: {
      endpoint: 'http://10.109.100.99:3000/v1',
      apiKey: 'sk-no-key',
      model: 'kimi-k2.6',
      timeout: 60000
    },
    embedding: { endpoint: '', apiKey: '', model: '', dimension: 0, timeout: 1000 },
    fullTextSearch: { connectionString: '', database: '' }
  });
  const llm = providers.llm;

  const prompt = RERANKER_SUB_QUERY_PROMPT.replace('{success_criteria}', 'Find login methods')
    .replace('{domain_context}', 'Network')
    .replace('{user_query}', 'How to login?')
    .replace('{question_analysis_section}', '')
    .replace('{sub_query_text}', 'firewall login')
    .replace('{doc_content}', 'Default IP is 10.251.251.251.');

  for (const test of [
    { label: 'max64_no_extra', maxTokens: 64 },
    { label: 'max128_no_extra', maxTokens: 128 },
    { label: 'max64_reasoning_low', maxTokens: 64, extra: { reasoning_effort: 'low' } },
    { label: 'max128_reasoning_low', maxTokens: 128, extra: { reasoning_effort: 'low' } }
  ]) {
    const start = Date.now();
    try {
      const r = await llm.chat([{ role: 'user', content: prompt }], {
        temperature: 0.3,
        maxTokens: test.maxTokens,
        extra: test.extra
      } as any);
      console.log(`[${test.label}] ${Date.now() - start}ms content="${r.content.trim()}"`);
    } catch (e: any) {
      console.log(`[${test.label}] ${Date.now() - start}ms ERROR: ${e.message?.slice(0, 120)}`);
    }
  }
}
main().catch(console.error);
