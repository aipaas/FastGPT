import 'dotenv/config';
import { createBuiltInProviders } from './src/adapters/builtIn/index';
import { createLogger, LogLevel } from './src/ports/logger';
import { RERANKER_SUB_QUERY_PROMPT } from './src/prompts/atomic/chunk_selector_prompts';

async function main() {
  const logger = createLogger({ level: LogLevel.DEBUG, prefix: 'test' });
  const llmConfig = {
    endpoint: process.env.LLM_ENDPOINT || 'http://10.109.100.99:3000/v1',
    apiKey: process.env.LLM_API_KEY || 'sk-no-key',
    model: process.env.LLM_MODEL || 'deepseek-v4-pro',
    timeout: 60000
  };
  const providers = createBuiltInProviders({
    logger,
    llm: llmConfig,
    embedding: {} as any,
    fullTextSearch: {} as any
  });
  const llm = providers.llm;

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
      'The default management interface is eth0 with IP 10.251.251.251/24. Connect directly and browse to https://10.251.251.251 to access the management console.'
    );

  console.log('=== Test 1: Without reasoning_effort ===');
  const start1 = Date.now();
  const r1 = await llm.chat([{ role: 'user', content: prompt }], {
    temperature: 0.3,
    maxTokens: 64
  });
  console.log(
    `Time: ${Date.now() - start1}ms, finishReason: ${(r1 as any)?._finishReason || 'N/A'}, content: "${r1.content.trim()}"`
  );

  console.log('=== Test 2: With reasoning_effort=off ===');
  const start2 = Date.now();
  const r2 = await llm.chat([{ role: 'user', content: prompt }], {
    temperature: 0.3,
    maxTokens: 64,
    extra: { reasoning_effort: 'off' }
  } as any);
  console.log(
    `Time: ${Date.now() - start2}ms, finishReason: ${(r2 as any)?._finishReason || 'N/A'}, content: "${r2.content.trim()}"`
  );

  console.log('=== Test 3: maxTokens=128, reasoning_effort=off ===');
  const start3 = Date.now();
  const r3 = await llm.chat([{ role: 'user', content: prompt }], {
    temperature: 0.3,
    maxTokens: 128,
    extra: { reasoning_effort: 'off' }
  } as any);
  console.log(
    `Time: ${Date.now() - start3}ms, finishReason: ${(r3 as any)?._finishReason || 'N/A'}, content: "${r3.content.trim()}"`
  );
}
main().catch(console.error);
