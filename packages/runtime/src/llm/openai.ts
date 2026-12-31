import OpenAI from "openai";
import type {
  ChatMessage,
  LLMCallRequest,
  LLMProviderAdapter,
  LLMStreamChunk,
} from "@piflow/core";

function toOpenAIMessages(
  systemPrompt: string,
  messages: ChatMessage[],
): OpenAI.Chat.Completions.ChatCompletionMessageParam[] {
  const out: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [];
  if (systemPrompt.trim()) {
    out.push({ role: "system", content: systemPrompt });
  }

  for (const m of messages) {
    if (m.role === "user") {
      out.push({ role: "user", content: m.content });
    } else if (m.role === "assistant") {
      if (m.toolCalls?.length) {
        out.push({
          role: "assistant",
          content: m.content || null,
          tool_calls: m.toolCalls.map((tc) => ({
            id: tc.id,
            type: "function",
            function: {
              name: tc.name,
              arguments: JSON.stringify(tc.arguments),
            },
          })),
        });
      } else {
        out.push({ role: "assistant", content: m.content });
      }
    } else if (m.role === "tool" && m.toolCallId) {
      out.push({
        role: "tool",
        tool_call_id: m.toolCallId,
        content: m.content,
      });
    }
  }
  return out;
}

/**
 * Native OpenAI & OpenAI-compatible (DeepSeek, OpenRouter, local vLLM) streaming adapter
 * with reasoning_content support and Prompt Cache Hit extraction.
 */
export class OpenAICompatibleAdapter implements LLMProviderAdapter {
  private readonly client: OpenAI;

  constructor(options: { apiKey: string; baseUrl?: string }) {
    this.client = new OpenAI({
      apiKey: options.apiKey,
      ...(options.baseUrl ? { baseURL: options.baseUrl } : {}),
    });
  }

  async *stream(req: LLMCallRequest): AsyncIterable<LLMStreamChunk> {
    const tools: OpenAI.Chat.Completions.ChatCompletionTool[] | undefined =
      req.tools.length > 0
        ? req.tools.map((t) => ({
            type: "function",
            function: {
              name: t.name,
              description: t.description,
              parameters: t.parameters as Record<string, unknown>,
            },
          }))
        : undefined;

    const stream = await this.client.chat.completions.create(
      {
        model: req.model,
        messages: toOpenAIMessages(req.systemPrompt, req.messages),
        ...(tools ? { tools } : {}),
        stream: true,
        stream_options: { include_usage: true },
      },
      { signal: req.signal },
    );

    const pendingTools = new Map<number, { id: string; name: string; rawArgs: string }>();

    for await (const chunk of stream) {
      const choice = chunk.choices?.[0];
      const delta = choice?.delta as
        | (OpenAI.Chat.Completions.ChatCompletionChunk.Choice.Delta & {
            reasoning_content?: string;
          })
        | undefined;

      if (delta?.reasoning_content) {
        yield { type: "thinking_delta", delta: delta.reasoning_content };
      }
      if (delta?.content) {
        yield { type: "text_delta", delta: delta.content };
      }
      if (delta?.tool_calls) {
        for (const tc of delta.tool_calls) {
          const idx = tc.index ?? 0;
          const existing = pendingTools.get(idx) ?? {
            id: tc.id || `call_${idx}`,
            name: "",
            rawArgs: "",
          };
          if (tc.id) existing.id = tc.id;
          if (tc.function?.name) existing.name += tc.function.name;
          if (tc.function?.arguments) existing.rawArgs += tc.function.arguments;
          pendingTools.set(idx, existing);
        }
      }

      if (chunk.usage) {
        const u = chunk.usage as OpenAI.Completions.CompletionUsage & {
          prompt_cache_hit_tokens?: number;
          prompt_cache_miss_tokens?: number;
          prompt_tokens_details?: { cached_tokens?: number };
        };
        const cacheRead =
          u.prompt_cache_hit_tokens ?? u.prompt_tokens_details?.cached_tokens ?? 0;
        const promptTotal = u.prompt_tokens ?? 0;
        const uncachedInput = Math.max(0, promptTotal - cacheRead);
        yield {
          type: "usage",
          usage: {
            input: uncachedInput,
            output: u.completion_tokens ?? 0,
            cacheRead,
            cacheWrite: 0,
          },
        };
      }
    }

    for (const [, tc] of [...pendingTools.entries()].sort((a, b) => a[0] - b[0])) {
      let parsedArgs: Record<string, unknown> = {};
      if (tc.rawArgs.trim()) {
        try {
          const parsed = JSON.parse(tc.rawArgs);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            parsedArgs = parsed as Record<string, unknown>;
          }
        } catch {
          parsedArgs = { _raw: tc.rawArgs };
        }
      }
      yield {
        type: "tool_call",
        toolCall: {
          id: tc.id,
          name: tc.name,
          arguments: parsedArgs,
        },
      };
    }
  }
}
