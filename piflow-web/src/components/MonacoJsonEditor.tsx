import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import * as monaco from "monaco-editor";
import editorWorker from "monaco-editor/esm/vs/editor/editor.worker?worker";
import jsonWorker from "monaco-editor/esm/vs/language/json/json.worker?worker";
import type { SettingsJsonSchema } from "../types";

// Configure Monaco web workers locally (100% offline, zero CDN dependency)
const monacoGlobal = globalThis as typeof globalThis & {
  MonacoEnvironment?: {
    getWorker: (_moduleId: string, label: string) => Worker;
  };
};

if (!monacoGlobal.MonacoEnvironment) {
  monacoGlobal.MonacoEnvironment = {
    getWorker(_moduleId: string, label: string): Worker {
      if (label === "json") {
        return new jsonWorker();
      }
      return new editorWorker();
    },
  };
}

export interface MonacoJsonEditorHandle {
  format: () => void;
  revealLine: (line: number, column?: number) => void;
  focusKey: (keyName: string) => void;
}

interface MonacoJsonEditorProps {
  modelUri: string;
  value: string;
  schema: SettingsJsonSchema;
  readOnly?: boolean;
  theme: "dark" | "light";
  onChange?: (nextValue: string) => void;
  onSave?: () => void;
}

export const MonacoJsonEditor = forwardRef<MonacoJsonEditorHandle, MonacoJsonEditorProps>(
  function MonacoJsonEditor(
    { modelUri, value, schema, readOnly = false, theme, onChange, onSave },
    ref,
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
    const onChangeRef = useRef(onChange);
    const onSaveRef = useRef(onSave);
    const suppressChangeRef = useRef(false);

    onChangeRef.current = onChange;
    onSaveRef.current = onSave;

    // Register JSON Schema for live VS Code autocomplete, hover docs, and squiggles
    useEffect(() => {
      monaco.languages.json.jsonDefaults.setDiagnosticsOptions({
        validate: true,
        allowComments: false,
        trailingCommas: "error",
        schemas: [
          {
            uri: schema.$id || "inmemory://piflow/settings.schema.json",
            fileMatch: ["inmemory://piflow/settings-*.json"],
            schema: schema as unknown as Record<string, unknown>,
          },
        ],
      });
    }, [schema]);

    // Mount standalone Monaco instance once
    useEffect(() => {
      if (!containerRef.current) return;

      const editor = monaco.editor.create(containerRef.current, {
        automaticLayout: true,
        fontSize: 13,
        lineHeight: 21,
        fontFamily: "'JetBrains Mono', 'Cascadia Code', 'Fira Code', Consolas, monospace",
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        tabSize: 2,
        insertSpaces: true,
        readOnly,
        theme: theme === "light" ? "vs" : "vs-dark",
        renderLineHighlight: "line",
        roundedSelection: true,
        smoothScrolling: true,
        padding: { top: 12, bottom: 16 },
        quickSuggestions: { other: true, comments: false, strings: true },
        suggestOnTriggerCharacters: true,
        bracketPairColorization: { enabled: true },
        guides: { indentation: true },
      });

      editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
        onSaveRef.current?.();
      });

      const sub = editor.onDidChangeModelContent(() => {
        if (suppressChangeRef.current) return;
        const current = editor.getModel()?.getValue() ?? "";
        onChangeRef.current?.(current);
      });

      editorRef.current = editor;

      return () => {
        sub.dispose();
        editor.dispose();
        editorRef.current = null;
      };
    }, []);

    // Switch or create URI-bound model per scope (preserves schema match & undo stack)
    useEffect(() => {
      const editor = editorRef.current;
      if (!editor) return;

      const uri = monaco.Uri.parse(modelUri);
      let model = monaco.editor.getModel(uri);
      if (!model) {
        model = monaco.editor.createModel(value, "json", uri);
      } else if (model.getValue() !== value) {
        suppressChangeRef.current = true;
        model.setValue(value);
        suppressChangeRef.current = false;
      }

      if (editor.getModel() !== model) {
        editor.setModel(model);
      }
    }, [modelUri]);

    // Sync external value updates into active model
    useEffect(() => {
      const editor = editorRef.current;
      const model = editor?.getModel();
      if (!editor || !model) return;
      if (model.uri.toString() !== monaco.Uri.parse(modelUri).toString()) return;
      if (model.getValue() !== value) {
        const position = editor.getPosition();
        suppressChangeRef.current = true;
        model.setValue(value);
        suppressChangeRef.current = false;
        if (position) {
          editor.setPosition(position);
        }
      }
    }, [value, modelUri]);

    useEffect(() => {
      editorRef.current?.updateOptions({ readOnly });
    }, [readOnly]);

    useEffect(() => {
      monaco.editor.setTheme(theme === "light" ? "vs" : "vs-dark");
    }, [theme]);

    useImperativeHandle(ref, () => ({
      format() {
        const editor = editorRef.current;
        if (!editor) return;
        void editor.getAction("editor.action.formatDocument")?.run();
      },
      revealLine(line: number, column = 1) {
        const editor = editorRef.current;
        if (!editor) return;
        editor.revealLineInCenter(line);
        editor.setPosition({ lineNumber: line, column });
        editor.focus();
      },
      focusKey(keyName: string) {
        const editor = editorRef.current;
        const model = editor?.getModel();
        if (!editor || !model) return;
        const leaf = keyName.split(".").pop() || keyName;
        const matches = model.findMatches(`"${leaf}"`, false, false, false, null, false);
        if (matches.length > 0) {
          const range = matches[0].range;
          editor.setSelection(range);
          editor.revealRangeInCenter(range);
          editor.focus();
        }
      },
    }));

    return <div ref={containerRef} className="monaco-host" />;
  },
);
