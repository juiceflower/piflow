import Anthropic from "@anthropic-ai/sdk";
import type {
  ChatMessage,
  LLMCallRequest,
  LLMProviderAdapter,
  LLMStreamChunk,
} from "@piflow/core";

function toAnthropicMessages(messages: ChatMessage[]): Anthropic.MessageParam[] {
  const out: Anthropic.MessageParam[] = [];
  for (const m of messages) {
    if (m.role === "user") {
      out.push({ role: "user", content: m.content });
    } else if (m.role === "assistant") {
      const blocks: Anthropic.ContentBlockParam[] = [];
      if (m.content) blocks.push({ type: "text", text: m.content });
      for (const tc of m.toolCalls ?? []) {
        blocks.push({
          type: "tool_use",
          id: tc.id,
          name: tc.name,
          input: tc.arguments,
        });
      }
      out.push({ role: "assistant", content: blocks.length ? blocks : m.content });
    } else if (m.role === "tool" && m.toolCallId) {
      out.push({
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: m.toolCallId,
            content: m.content,
            is_error: Boolean(m.isError),
          },
        ],
      });
    }
  }
  return out;
}

/**
 * Native Anthropic Claude streaming adapter with tool_use accumulation and prompt cache stats.
 */
export class AnthropicAdapter implements LLMProviderAdapter {
  private readonly client: Anthropic;

  constructor(options: { apiKey: string; baseUrl?: string }) {
    this.client = new Anthropic({
      apiKey: options.apiKey,
      ...(options.baseUrl ? { baseURL: options.baseUrl } : {}),
    });
  }

  async *stream(req: LLMCallRequest): AsyncIterable<LLMStreamChunk> {
    const tools: Anthropic.Tool[] | undefined =
      req.tools.length > 0
        ? req.tools.map((t) => ({
            name: t.name,
            description: t.description,
            input_schema: t.parameters as Anthropic.Tool.InputSchema,
          }))
        : undefined;

    const stream = this.client.messages.stream(
      {
        model: req.model,
        max_tokens: 8192,
        ...(req.systemPrompt.trim() ? { system: req.systemPrompt } : {}),
        messages: toAnthropicMessages(req.messages),
        ...(tools ? { tools } : {}),
      },
      { signal: req.signal },
    );

    const activeTools = new Map<number, { id: string; name: string; rawJson: string }>();

    for await (const evt of stream) {
      if (evt.type === "content_block_start") {
        if (evt.content_block.type === "tool_use") {
          activeTools.set(evt.index, {
            id: evt.content_block.id,
            name: evt.content_block.name,
            rawJson: "",
          });
        }
      } else if (evt.type === "content_block_delta") {
        if (evt.delta.type === "text_delta") {
          yield { type: "text_delta", delta: evt.delta.text };
        } else if (evt.delta.type === "thinking_delta") {
          yield { type: "thinking_delta", delta: evt.delta.thinking };
        } else if (evt.delta.type === "input_json_delta") {
          const item = activeTools.get(evt.index);
          if (item) item.rawJson += evt.delta.partial_json;
        }
      } else if (evt.type === "content_block_stop") {
        const item = activeTools.get(evt.index);
        if (item) {
          let args: Record<string, unknown> = {};
          if (item.rawJson.trim()) {
            try {
              args = JSON.parse(item.rawJson) as Record<string, unknown>;
            } catch {
              args = { _raw: item.rawJson };
            }
          }
          yield {
            type: "tool_call",
            toolCall: { id: item.id, name: item.name, arguments: args },
          };
          activeTools.delete(evt.index);
        }
      } else if (evt.type === "message_start" && evt.message.usage) {
        const u = evt.message.usage as {
          input_tokens?: number;
          cache_read_input_tokens?: number;
          cache_creation_input_tokens?: number;
        };
        yield {
          type: "usage",
          usage: {
            input: u.input_tokens ?? 0,
            cacheRead: u.cache_read_input_tokens ?? 0,
            cacheWrite: u.cache_creation_input_tokens ?? 0,
          },
        };
      } else if (evt.type === "message_delta" && evt.usage) {
        yield {
          type: "usage",
          usage: {
            output: evt.usage.output_tokens ?? 0,
          },
        };
      }
    }
  }
}
