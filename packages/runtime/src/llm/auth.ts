import fs from "node:fs";
import path from "node:path";
import type { ProviderCredentialInfo } from "@piflow/core";

export function maskSecretKey(rawKey: string): string {
  const k = rawKey.trim();
  if (k.length <= 8) return "••••••••";
  return `${k.slice(0, 4)}••••${k.slice(-4)}`;
}

export interface StoredProviderCredential {
  type: "api_key";
  key: string;
  baseUrl?: string;
}

interface AuthStoreFile {
  version: 1;
  providers: Record<string, StoredProviderCredential>;
}

const ENV_KEY_MAP: Record<string, { keyVar: string; baseUrlVar?: string; defaultBaseUrl?: string }> = {
  deepseek: {
    keyVar: "DEEPSEEK_API_KEY",
    baseUrlVar: "DEEPSEEK_BASE_URL",
    defaultBaseUrl: "https://api.deepseek.com",
  },
  openai: {
    keyVar: "OPENAI_API_KEY",
    baseUrlVar: "OPENAI_BASE_URL",
  },
  anthropic: {
    keyVar: "ANTHROPIC_API_KEY",
    baseUrlVar: "ANTHROPIC_BASE_URL",
  },
  gemini: {
    keyVar: "GEMINI_API_KEY",
    baseUrlVar: "GEMINI_BASE_URL",
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta/openai/",
  },
  openrouter: {
    keyVar: "OPENROUTER_API_KEY",
    baseUrlVar: "OPENROUTER_BASE_URL",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
  },
  ollama: {
    keyVar: "OLLAMA_API_KEY",
    baseUrlVar: "OLLAMA_BASE_URL",
    defaultBaseUrl: "http://127.0.0.1:11434/v1",
  },
};

/**
 * AuthStore: Manages local provider API credentials in ~/.piflow/auth.json (0600)
 * with environment variable fallback.
 */
export class AuthStore {
  readonly authPath: string;

  constructor(authPath: string) {
    this.authPath = path.resolve(authPath);
  }

  private readFile(): AuthStoreFile {
    if (!fs.existsSync(this.authPath)) {
      return { version: 1, providers: {} };
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.authPath, "utf-8")) as Record<string, unknown>;
      if (parsed && typeof parsed.providers === "object" && parsed.providers !== null) {
        return {
          version: 1,
          providers: parsed.providers as Record<string, StoredProviderCredential>,
        };
      }
      // Support flat legacy auth.json format
      const flat: Record<string, StoredProviderCredential> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (v && typeof v === "object" && "key" in v && typeof (v as { key: unknown }).key === "string") {
          const rec = v as { key: string; base_url?: string; baseUrl?: string };
          flat[k] = { type: "api_key", key: rec.key, baseUrl: rec.baseUrl ?? rec.base_url };
        }
      }
      return { version: 1, providers: flat };
    } catch {
      return { version: 1, providers: {} };
    }
  }

  private writeFile(store: AuthStoreFile): void {
    fs.mkdirSync(path.dirname(this.authPath), { recursive: true });
    const tmp = `${this.authPath}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(store, null, 2)}\n`, "utf-8");
    try {
      fs.chmodSync(tmp, 0o600);
    } catch {
      // Ignore chmod errors on Windows
    }
    fs.renameSync(tmp, this.authPath);
  }

  setApiKey(provider: string, key: string, baseUrl?: string): void {
    const prov = provider.trim().toLowerCase();
    const store = this.readFile();
    store.providers[prov] = {
      type: "api_key",
      key: key.trim(),
      ...(baseUrl?.trim() ? { baseUrl: baseUrl.trim() } : {}),
    };
    this.writeFile(store);
  }

  removeProvider(provider: string): boolean {
    const prov = provider.trim().toLowerCase();
    const store = this.readFile();
    if (!(prov in store.providers)) return false;
    delete store.providers[prov];
    this.writeFile(store);
    return true;
  }

  resolveCredential(provider: string): { apiKey: string; baseUrl?: string } | null {
    const prov = provider.trim().toLowerCase();
    const envMeta = ENV_KEY_MAP[prov];

    // 1. Environment variables take priority for CI / temporary overrides
    const envKey = envMeta ? process.env[envMeta.keyVar] : process.env[`${prov.toUpperCase()}_API_KEY`];
    if (envKey?.trim()) {
      const envBase = envMeta?.baseUrlVar ? process.env[envMeta.baseUrlVar] : undefined;
      return {
        apiKey: envKey.trim(),
        baseUrl: envBase?.trim() || envMeta?.defaultBaseUrl,
      };
    }

    // 2. Stored ~/.piflow/auth.json
    const store = this.readFile();
    const saved = store.providers[prov];
    if (saved?.key?.trim()) {
      return {
        apiKey: saved.key.trim(),
        baseUrl: saved.baseUrl || envMeta?.defaultBaseUrl,
      };
    }

    return null;
  }

  listConfiguredProviders(): string[] {
    const configured = new Set<string>();
    const store = this.readFile();
    for (const [prov, cred] of Object.entries(store.providers)) {
      if (cred?.key?.trim()) configured.add(prov);
    }
    for (const [prov, meta] of Object.entries(ENV_KEY_MAP)) {
      if (process.env[meta.keyVar]?.trim()) configured.add(prov);
    }
    return [...configured].sort();
  }

  listProviderDetails(): ProviderCredentialInfo[] {
    const out = new Map<string, ProviderCredentialInfo>();
    const store = this.readFile();
    for (const [prov, cred] of Object.entries(store.providers)) {
      if (cred?.key?.trim()) {
        out.set(prov, {
          provider: prov,
          source: "auth.json",
          maskedKey: maskSecretKey(cred.key),
          ...(cred.baseUrl ? { baseUrl: cred.baseUrl } : {}),
        });
      }
    }
    for (const [prov, meta] of Object.entries(ENV_KEY_MAP)) {
      const envKey = process.env[meta.keyVar]?.trim();
      if (envKey) {
        const envBase = meta.baseUrlVar ? process.env[meta.baseUrlVar]?.trim() : undefined;
        out.set(prov, {
          provider: prov,
          source: "env",
          maskedKey: maskSecretKey(envKey),
          ...(envBase || meta.defaultBaseUrl ? { baseUrl: envBase || meta.defaultBaseUrl } : {}),
        });
      }
    }
    return [...out.values()].sort((a, b) => a.provider.localeCompare(b.provider));
  }

  readRawAuthJson(masked = true): string {
    const store = this.readFile();
    if (!masked) {
      return `${JSON.stringify(store, null, 2)}\n`;
    }
    const safeProviders: Record<string, StoredProviderCredential> = {};
    for (const [prov, cred] of Object.entries(store.providers)) {
      safeProviders[prov] = {
        ...cred,
        key: maskSecretKey(cred.key),
      };
    }
    return `${JSON.stringify({ version: 1, providers: safeProviders }, null, 2)}\n`;
  }

  saveRawAuthJson(rawText: string): void {
    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("auth.json root must be a JSON object");
    }
    const rawProviders = parsed.providers;
    if (!rawProviders || typeof rawProviders !== "object" || Array.isArray(rawProviders)) {
      throw new Error("auth.json must contain a 'providers' object");
    }

    const existing = this.readFile().providers;
    const nextProviders: Record<string, StoredProviderCredential> = {};
    for (const [prov, val] of Object.entries(rawProviders as Record<string, unknown>)) {
      if (!val || typeof val !== "object" || Array.isArray(val)) {
        throw new Error(`Provider '${prov}' entry must be a JSON object`);
      }
      const rec = val as Record<string, unknown>;
      const rawKey = typeof rec.key === "string" ? rec.key.trim() : "";
      if (!rawKey) {
        throw new Error(`Provider '${prov}' must include a non-empty 'key' string`);
      }
      // Preserve existing real secret if user saved masked placeholder untouched
      const finalKey =
        rawKey.includes("••••") && existing[prov]?.key ? existing[prov].key : rawKey;
      const baseUrl =
        typeof rec.baseUrl === "string" && rec.baseUrl.trim() ? rec.baseUrl.trim() : undefined;
      nextProviders[prov.trim().toLowerCase()] = {
        type: "api_key",
        key: finalKey,
        ...(baseUrl ? { baseUrl } : {}),
      };
    }

    this.writeFile({ version: 1, providers: nextProviders });
  }
}
