import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * AgentPaths: Zero-pollution path manager consolidating global state in ~/.piflow/
 * and optional version-controlled project overrides in <workspace>/.piflow/.
 */
export class AgentPaths {
  readonly home: string;

  constructor(homeDir?: string) {
    const raw = homeDir ?? process.env.PIFLOW_HOME ?? path.join(os.homedir(), ".piflow");
    this.home = path.resolve(raw);
  }

  // ── Global ~/.piflow/ paths ──
  get settingsPath(): string {
    return path.join(this.home, "settings.json");
  }

  get authPath(): string {
    return path.join(this.home, "auth.json");
  }

  get systemPromptPath(): string {
    return path.join(this.home, "SYSTEM.md");
  }

  get memoryPath(): string {
    return path.join(this.home, "MEMORY.md");
  }

  get mcpConfigPath(): string {
    return path.join(this.home, "mcp.json");
  }

  get sessionsDir(): string {
    return path.join(this.home, "sessions");
  }

  get skillsDir(): string {
    return path.join(this.home, "skills");
  }

  get promptsDir(): string {
    return path.join(this.home, "prompts");
  }

  get spilloverDir(): string {
    return path.join(this.home, "spillover");
  }

  // ── Workspace <cwd>/.piflow/ paths ──
  projectDir(cwd: string): string {
    return path.join(path.resolve(cwd), ".piflow");
  }

  projectSettingsPath(cwd: string): string {
    return path.join(this.projectDir(cwd), "settings.json");
  }

  projectSystemPromptPath(cwd: string): string {
    return path.join(this.projectDir(cwd), "SYSTEM.md");
  }

  projectMemoryPath(cwd: string): string {
    return path.join(this.projectDir(cwd), "MEMORY.md");
  }

  projectMcpConfigPath(cwd: string): string {
    return path.join(this.projectDir(cwd), "mcp.json");
  }

  projectSkillsDir(cwd: string): string {
    return path.join(this.projectDir(cwd), "skills");
  }

  projectAgentsMdPath(cwd: string): string {
    return path.join(path.resolve(cwd), "AGENTS.md");
  }

  projectSessionDir(cwd: string): string {
    const resolved = path.resolve(cwd);
    const digest = createHash("sha256").update(resolved).digest("hex").slice(0, 8);
    const base = path
      .basename(resolved)
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^[._-]+|[._-]+$/g, "")
      .slice(0, 32);
    const dir = path.join(this.sessionsDir, `${base || "workspace"}-${digest}`);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  ensureDirectories(): void {
    for (const dir of [
      this.home,
      this.sessionsDir,
      this.skillsDir,
      this.promptsDir,
      this.spilloverDir,
    ]) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
}
