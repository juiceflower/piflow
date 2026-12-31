import type { StructuredDiff } from "@piflow/core/types";

interface DiffViewProps {
  diff: StructuredDiff;
  compact?: boolean;
}

export function DiffView({ diff, compact = false }: DiffViewProps) {
  const lines = diff.unifiedDiff.split("\n");

  return (
    <div className={`diff-card ${compact ? "diff-compact" : ""}`}>
      <div className="diff-header">
        <code className="diff-path">{diff.path}</code>
        <div className="diff-stats">
          {diff.isNewFile && <span className="pill pill-project">NEW</span>}
          <span className="diff-add">+{diff.additions}</span>
          <span className="diff-del">-{diff.deletions}</span>
        </div>
      </div>
      <pre className="diff-body">
        {lines.map((line, idx) => {
          let cls = "diff-line";
          if (line.startsWith("+++") || line.startsWith("---")) cls += " diff-meta";
          else if (line.startsWith("@@")) cls += " diff-hunk";
          else if (line.startsWith("+")) cls += " diff-ins";
          else if (line.startsWith("-")) cls += " diff-rem";
          return (
            <div key={idx} className={cls}>
              {line || " "}
            </div>
          );
        })}
      </pre>
    </div>
  );
}
