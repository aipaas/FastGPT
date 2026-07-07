// src/agent/system_prompt.ts
// System prompt builder — thin assembly of prompt templates from prompts/.
// All prompt content lives in prompts/system.ts for maintainability.

import { getPlaybookContent } from './playbooks/templates';
import { fullPrompt, searchOnlyPrompt } from '../prompts/system';

/** Build full system prompt from playbook + mode */
export function buildSystemPrompt(playbook: string, searchOnly: boolean): string {
  const playbookContent = getPlaybookContent(playbook, searchOnly);
  return searchOnly ? searchOnlyPrompt(playbookContent) : fullPrompt(playbookContent);
}
