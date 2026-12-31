import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import * as monaco from "monaco-editor";
import editorWorker from "monaco-editor/esm/vs/editor/editor.worker?worker";
import jsonWorker from "monaco-editor/esm/vs/language/json/json.worker?worker";

const g = globalThis as typeof globalThis & {
  MonacoEnvironment?: { getWorker: (_id: string, label: string) => Worker };
};

if (!g.MonacoEnvironment) {
  g.MonacoEnvironment = {
    getWorker(_id: string, label: string): Worker {
      return label === "json" ? new jsonWorker() : new editorWorker();
    },
  };
}

export interface MonacoEditorHandle {
  format: () => void;
  revealLine: (line: number, column?: number) => void;
  focusKey: (keyName: string) => void;
}

interface MonacoEditorProps {
  modelUri: string;
  language: "json" | "markdown";
  value: string;
  jsonSchema?: Record<string, unknown>;
  schemaMatch?: string[];
  readOnly?: boolean;
  theme: "dark" | "light";
  onChange?: (next: string) => void;
  onSave?: () => void;
}

const registeredSchemas = new Map<
  string,
  { uri: string; fileMatch: string[]; schema: Record<string, unknown> }
>();

export const MonacoEditor = forwardRef<MonacoEditorHandle, MonacoEditorProps>(function MonacoEditor(
  { modelUri, language, value, jsonSchema, schemaMatch, readOnly = false, theme, onChange, onSave },
  ref,
) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const onChangeRef = useRef(onChange);
  const onSaveRef = useRef(onSave);
  const suppressRef = useRef(false);

  onChangeRef.current = onChange;
  onSaveRef.current = onSave;

  useEffect(() => {
    if (!jsonSchema) return;
    const uri = (jsonSchema.$id as string | undefined) || `inmemory://piflow/schema-${modelUri}`;
    const fileMatch = schemaMatch ?? [modelUri];
    registeredSchemas.set(uri, { uri, fileMatch, schema: jsonSchema });
    monaco.languages.json.jsonDefaults.setDiagnosticsOptions({
      validate: true,
      allowComments: false,
      trailingCommas: "error",
      schemas: [...registeredSchemas.values()],
    });
  }, [jsonSchema, modelUri, schemaMatch?.join(",")]);

  useEffect(() => {
    if (!hostRef.current) return;
    const editor = monaco.editor.create(hostRef.current, {
      automaticLayout: true,
      fontSize: 13,
      lineHeight: 21,
      fontFamily: "'JetBrains Mono', 'Cascadia Code', 'Fira Code', Consolas, monospace",
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      wordWrap: language === "markdown" ? "on" : "off",
      tabSize: 2,
      insertSpaces: true,
      readOnly,
      theme: theme === "light" ? "vs" : "vs-dark",
      renderLineHighlight: "line",
      padding: { top: 12, bottom: 16 },
      quickSuggestions: { other: true, comments: false, strings: true },
      bracketPairColorization: { enabled: true },
    });

    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
      onSaveRef.current?.();
    });

    const sub = editor.onDidChangeModelContent(() => {
      if (suppressRef.current) return;
      onChangeRef.current?.(editor.getModel()?.getValue() ?? "");
    });

    editorRef.current = editor;
    return () => {
      sub.dispose();
      editor.dispose();
      editorRef.current = null;
    };
  }, []);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const uri = monaco.Uri.parse(modelUri);
    let model = monaco.editor.getModel(uri);
    if (!model) {
      model = monaco.editor.createModel(value, language, uri);
    } else {
      if (model.getLanguageId() !== language) {
        monaco.editor.setModelLanguage(model, language);
      }
      if (model.getValue() !== value) {
        suppressRef.current = true;
        model.setValue(value);
        suppressRef.current = false;
      }
    }
    if (editor.getModel() !== model) {
      editor.setModel(model);
    }
    editor.updateOptions({ wordWrap: language === "markdown" ? "on" : "off" });
  }, [modelUri, language]);

  useEffect(() => {
    const editor = editorRef.current;
    const model = editor?.getModel();
    if (!editor || !model) return;
    if (model.uri.toString() !== monaco.Uri.parse(modelUri).toString()) return;
    if (model.getValue() !== value) {
      const pos = editor.getPosition();
      suppressRef.current = true;
      model.setValue(value);
      suppressRef.current = false;
      if (pos) editor.setPosition(pos);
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
      void editorRef.current?.getAction("editor.action.formatDocument")?.run();
    },
    revealLine(line: number, column = 1) {
      const ed = editorRef.current;
      if (!ed) return;
      ed.revealLineInCenter(line);
      ed.setPosition({ lineNumber: line, column });
      ed.focus();
    },
    focusKey(keyName: string) {
      const ed = editorRef.current;
      const model = ed?.getModel();
      if (!ed || !model) return;
      const leaf = keyName.split(".").pop() || keyName;
      const matches = model.findMatches(`"${leaf}"`, false, false, false, null, false);
      if (matches.length > 0) {
        ed.setSelection(matches[0].range);
        ed.revealRangeInCenter(matches[0].range);
        ed.focus();
      }
    },
  }));

  return <div ref={hostRef} className="monaco-host" />;
});
