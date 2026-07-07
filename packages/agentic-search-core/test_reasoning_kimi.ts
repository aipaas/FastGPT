import 'dotenv/config';
import { createBuiltInProviders } from './src/adapters/builtIn/index';
import { createLogger, LogLevel } from './src/ports/logger';
import { RERANKER_SUB_QUERY_PROMPT } from './src/prompts/atomic/chunk_selector_prompts';

async function test(model: string, extra?: Record<string, unknown>) {
  const logger = createLogger({ level: LogLevel.WARN, prefix: 'test' });
  const llmConfig = {
    endpoint: process.env.LLM_ENDPOINT || 'http://10.109.100.99:3000/v1',
    apiKey: process.env.LLM_API_KEY || 'sk-no-key',
    model,
    timeout: 60000
  };
  const providers = createBuiltInProviders({
    logger,
    llm: llmConfig,
    embedding: {} as any,
    fullTextSearch: {} as any
  });
  const prompt = RERANKER_SUB_QUERY_PROMPT.replace(
    '{success_criteria}',
    'Find login methods for firewalls'
  )
    .replace('{domain_context}', 'Network security products')
    .replace('{user_query}', 'How to log into firewall without IP?')
    .replace('{question_analysis_section}', '')
    .replace('{sub_query_text}', 'firewall default IP address console login')
    .replace(
      '{doc_content}',
      'The default management interface is eth0 with IP 10.251.251.251/24. Connect directly to access the management console.'
    );

  const label = extra ? `${model} + reasoning=${extra.reasoning_effort}` : model;
  const start = Date.now();
  try {
    const r = await llm.chat([{ role: 'user', content: prompt }], {
      temperature: 0.3,
      maxTokens: 64,
      extra
    } as any);
    console.log(
      `[${label}] ${Date.now() - start}ms finishReason=${(r as any)._finishReason || 'N/A'} content="${r.content.trim()}"`
    );
  } catch (e: any) {
    console.log(`[${label}] ${Date.now() - start}ms ERROR: ${e.message?.slice(0, 120)}`);
  }
}

async function main() {
  // Test kimi-k2.6
  await test('kimi-k2.6');
  await test('kimi-k2.6', { reasoning_effort: 'low' });
  // Also test with maxTokens=128
  const logger = createLogger({ level: LogLevel.WARN, prefix: 'test' });
  const providers = createBuiltInProviders({
    logger,
    llm: {
      endpoint: process.env.LLM_ENDPOINT || 'http://10.109.100.99:3000/v1',
      apiKey: process.env.LLM_API_KEY || 'sk-no-key',
      model: 'kimi-k2.6',
      timeout: 60000
    },
    embedding: {} as any,
    fullTextSearch: {} as any
  });
  const prompt = RERANKER_SUB_QUERY_PROMPT.replace('{success_criteria}', 'Find login methods')
    .replace('{domain_context}', 'Network')
    .replace('{user_query}', 'How to login?')
    .replace('{question_analysis_section}', '')
    .replace('{sub_query_text}', 'firewall login')
    .replace('{doc_content}', 'Default IP is 10.251.251.251.');
  const start = Date.now();
  try {
    const r = await providers.llm.chat([{ role: 'user', content: prompt }], {
      temperature: 0.3,
      maxTokens: 128,
      extra: { reasoning_effort: 'low' }
    } as any);
    console.log(
      `[kimi-k2.6 + maxTokens=128, reasoning=low] ${Date.now() - start}ms content="${r.content.trim()}"`
    );
  } catch (e: any) {
    console.log(
      `[kimi-k2.6 + maxTokens=128, reasoning=low] ${Date.now() - start}ms ERROR: ${e.message?.slice(0, 120)}`
    );
  }
}
main().catch(console.error);
