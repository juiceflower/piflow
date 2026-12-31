import fs from "node:fs";
import path from "node:path";
import {
  type AgentPaths,
  estimateTokens,
  type PiflowPlugin,
  type SettingsScope,
  type SkillRecord,
} from "@piflow/core";

const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,48}$/;

function parseSkillMarkdown(
  filePath: string,
  folderName: string,
  scope: SettingsScope | "agents",
  disabledSet: Set<string>,
): SkillRecord | null {
  try {
    const raw = fs.readFileSync(filePath, "utf-8");
    let name = folderName;
    let description = `Skill loaded from ${filePath}`;
    const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw);
    if (fm) {
      const nameMatch = /^name:\s*(.+)$/m.exec(fm[1]);
      const descMatch = /^description:\s*(.+)$/m.exec(fm[1]);
      if (nameMatch) name = nameMatch[1].trim().replace(/^["']|["']$/g, "");
      if (descMatch) description = descMatch[1].trim().replace(/^["']|["']$/g, "");
    }
    const id = `skill:${name}`;
    return {
      id,
      slug: folderName,
      name,
      description,
      scope,
      sourcePath: filePath,
      content: raw,
      tokens: raw.trim() ? estimateTokens(raw) : 0,
      enabled: !disabledSet.has(id),
      editable: scope !== "agents",
    };
  } catch {
    return null;
  }
}

export function inspectSkills(
  paths: AgentPaths,
  workspace: string,
  disabledLayerIds: string[] = [],
): SkillRecord[] {
  const disabledSet = new Set(disabledLayerIds);
  const sources: Array<{ dir: string; scope: SettingsScope | "agents" }> = [
    { dir: paths.skillsDir, scope: "global" },
    { dir: paths.projectSkillsDir(workspace), scope: "project" },
    { dir: path.join(path.resolve(workspace), ".agents", "skills"), scope: "agents" },
  ];

  const found = new Map<string, SkillRecord>();
  for (const { dir, scope } of sources) {
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) continue;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const skillFile = path.join(dir, entry.name, "SKILL.md");
      if (fs.existsSync(skillFile) && fs.statSync(skillFile).isFile()) {
        const parsed = parseSkillMarkdown(skillFile, entry.name, scope, disabledSet);
        if (parsed) {
          found.set(parsed.id, parsed);
        }
      }
    }
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function resolveSkillDir(paths: AgentPaths, workspace: string, scope: SettingsScope, slug: string): string {
  const cleanSlug = slug.trim().toLowerCase();
  if (!SLUG_RE.test(cleanSlug)) {
    throw new Error(
      `Invalid skill slug '${slug}'. Use lowercase letters, numbers, '-' or '_' (e.g. 'code-review').`,
    );
  }
  const root = path.resolve(scope === "global" ? paths.skillsDir : paths.projectSkillsDir(workspace));
  const target = path.resolve(root, cleanSlug);
  if (!target.startsWith(root + path.sep)) {
    throw new Error("Skill path escapes skills directory");
  }
  return target;
}

export function saveSkillFile(
  paths: AgentPaths,
  workspace: string,
  scope: SettingsScope,
  slug: string,
  content: string,
): SkillRecord {
  const dir = resolveSkillDir(paths, workspace, scope, slug);
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, "SKILL.md");
  const normalized = content.endsWith("\n") ? content : `${content}\n`;
  fs.writeFileSync(filePath, normalized, "utf-8");
  const parsed = parseSkillMarkdown(filePath, path.basename(dir), scope, new Set());
  if (!parsed) {
    throw new Error(`Failed to parse saved skill at ${filePath}`);
  }
  return parsed;
}

export function deleteSkillFile(
  paths: AgentPaths,
  workspace: string,
  scope: SettingsScope,
  slug: string,
): boolean {
  const dir = resolveSkillDir(paths, workspace, scope, slug);
  if (!fs.existsSync(dir)) return false;
  fs.rmSync(dir, { recursive: true, force: true });
  return true;
}

/**
 * Built-in Skills Plugin: discovers SKILL.md bundles from ~/.piflow/skills/ and
 * <workspace>/.piflow/skills/ and exposes each skill as a toggleable prompt layer.
 */
export function createSkillsPlugin(paths: AgentPaths, workspace: string): PiflowPlugin {
  return {
    id: "piflow.skills",
    name: "Markdown Skills Loader",
    version: "0.2.0",
    description:
      "Discovers SKILL.md files from global and workspace skill directories and mounts them as inspectable prompt layers.",
    builtin: true,
    setup(ctx) {
      const skills = inspectSkills(paths, workspace);
      for (const skill of skills) {
        ctx.registerPromptLayer({
          id: skill.id,
          layer: () => {
            const latest =
              fs.existsSync(skill.sourcePath) && fs.statSync(skill.sourcePath).isFile()
                ? fs.readFileSync(skill.sourcePath, "utf-8").trim()
                : "";
            return {
              id: skill.id,
              kind: "skill",
              title: `Skill: ${skill.name}`,
              description: skill.description,
              sourcePath: skill.sourcePath,
              editable: false,
              content: latest ? `# Skill: ${skill.name}\n\n${latest}` : "",
              pluginId: "piflow.skills",
            };
          },
        });
      }
    },
  };
}
