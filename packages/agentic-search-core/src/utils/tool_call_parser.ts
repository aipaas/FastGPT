// src/utils/tool_call_parser.ts
// Multi-format tool call parsers extracted from diting-rag-ts/src/agent/tools.ts.
// Handles 5 model formats: @tool, XML <tool_call>, Minimax, <invoke>, <direct_tag>.
// Orchestrated by parseAllToolCalls().

import { TOOLS } from './constants';
import { stripThinkBlocks } from './text';

const registeredToolNames = [
  TOOLS.SEARCH,
  TOOLS.QUERY_REWRITE,
  TOOLS.SUMMARY,
  TOOLS.ASSESS,
  TOOLS.DONE
];

const toolNamePattern = registeredToolNames.join('|');

export function parseTextToolCall(
  content: string
): { name: string; args: Record<string, unknown> } | null {
  const cleaned = stripThinkBlocks(content);
  // Match: @tool_name({"key": "value"}) or @tool_name(key=value)
  const regex = new RegExp(
    `(?:^|\\s)@(${toolNamePattern})(?:\\s*\\(\\s*({[\\s\\S]*?})\\s*\\))?`,
    'm'
  );
  const match = cleaned.match(regex);
  if (!match) return null;
  const name = match[1];
  let args: Record<string, unknown> = {};
  if (match[2]) {
    try {
      args = JSON.parse(match[2]);
    } catch {
      /* keep empty */
    }
  }
  return { name, args };
}

export function parseToolCallXml(
  content: string
): Array<{ name: string; args: Record<string, unknown> }> {
  const results: Array<{ name: string; args: Record<string, unknown> }> = [];
  const regex = /<tool_call>([\s\S]*?)<\/tool_call>/g;
  let match;
  while ((match = regex.exec(content)) !== null) {
    const block = match[1];
    const nameMatch = block.match(/<tool_name>(\w+)<\/tool_name>/);
    const argsMatch = block.match(/<arguments>([\s\S]*?)<\/arguments>/);
    if (nameMatch) {
      let args: Record<string, unknown> = {};
      if (argsMatch) {
        try {
          args = JSON.parse(argsMatch[1].trim());
        } catch {
          /* keep raw */
        }
      }
      if ((registeredToolNames as readonly string[]).includes(nameMatch[1])) {
        results.push({ name: nameMatch[1], args });
      }
    }
  }
  return results;
}

export function parseToolCallMinimax(
  content: string
): Array<{ name: string; args: Record<string, unknown> }> {
  const results: Array<{ name: string; args: Record<string, unknown> }> = [];
  // Minimax format: <tool_call>{"name": "...", "arguments": {...}}</tool_call>
  const regex = /<tool_call>(\{[\s\S]*?\})<\/tool_call>/g;
  let match;
  while ((match = regex.exec(content)) !== null) {
    try {
      const obj = JSON.parse(match[1]);
      if (obj.name && (registeredToolNames as readonly string[]).includes(obj.name)) {
        results.push({ name: obj.name, args: obj.arguments || {} });
      }
    } catch {
      /* skip */
    }
  }
  return results;
}

function parseInvokeXml(content: string): Array<{ name: string; args: Record<string, unknown> }> {
  const results: Array<{ name: string; args: Record<string, unknown> }> = [];
  const regex = /<invoke\s+name="(\w+)"\s*>([\s\S]*?)<\/invoke>/g;
  let match;
  while ((match = regex.exec(content)) !== null) {
    if ((registeredToolNames as readonly string[]).includes(match[1])) {
      results.push({ name: match[1], args: { query: match[2].trim() } });
    }
  }
  return results;
}

function parseDirectTagXml(
  content: string
): Array<{ name: string; args: Record<string, unknown> }> {
  const results: Array<{ name: string; args: Record<string, unknown> }> = [];
  for (const tn of registeredToolNames) {
    const regex = new RegExp(`<${tn}>([\\s\\S]*?)</${tn}>`, 'g');
    let match;
    while ((match = regex.exec(content)) !== null) {
      let text = match[1].trim();
      if (text.startsWith('{')) {
        try {
          const obj = JSON.parse(text);
          results.push({ name: tn, args: obj });
        } catch {
          /* skip */
        }
      } else {
        results.push({ name: tn, args: { content: text } });
      }
    }
  }
  return results;
}

/** Unified entry point: try all parsers, return first that matches */
export function parseAllToolCalls(
  content: string
): Array<{ name: string; args: Record<string, unknown> }> {
  if (!content) return [];
  const cleaned = stripThinkBlocks(content);

  // Try each parser in order
  const xmlCalls = parseToolCallXml(cleaned);
  if (xmlCalls.length > 0) return xmlCalls;

  const minimaxCalls = parseToolCallMinimax(cleaned);
  if (minimaxCalls.length > 0) return minimaxCalls;

  const invokeCalls = parseInvokeXml(cleaned);
  if (invokeCalls.length > 0) return invokeCalls;

  const directCalls = parseDirectTagXml(cleaned);
  if (directCalls.length > 0) return directCalls;

  // Text format: scan for individual @tool() calls
  const results: Array<{ name: string; args: Record<string, unknown> }> = [];
  const regex = new RegExp(
    `(?:^|\\s)@(${toolNamePattern})(?:\\s*\\(\\s*(\\{[\\s\\S]*?\\})\\s*\\))?`,
    'gm'
  );
  let match;
  while ((match = regex.exec(cleaned)) !== null) {
    let args: Record<string, unknown> = {};
    if (match[2]) {
      try {
        args = JSON.parse(match[2]);
      } catch {
        /* keep empty */
      }
    }
    results.push({ name: match[1], args });
  }
  return results;
}
