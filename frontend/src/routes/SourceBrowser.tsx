import { useEffect, useMemo, useRef, useState } from "react";
import { ExplainBox } from "../components/ExplainBox";
import hljs from "highlight.js/lib/core";
import python from "highlight.js/lib/languages/python";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import json from "highlight.js/lib/languages/json";
import css from "highlight.js/lib/languages/css";
import ini from "highlight.js/lib/languages/ini";
import yaml from "highlight.js/lib/languages/yaml";
import markdown from "highlight.js/lib/languages/markdown";

hljs.registerLanguage("python", python);
hljs.registerLanguage("typescript", typescript);
hljs.registerLanguage("tsx", typescript);
hljs.registerLanguage("xml", xml);
hljs.registerLanguage("html", xml);
hljs.registerLanguage("json", json);
hljs.registerLanguage("css", css);
hljs.registerLanguage("ini", ini);
hljs.registerLanguage("toml", ini);
hljs.registerLanguage("yaml", yaml);
hljs.registerLanguage("markdown", markdown);

// Raw imports — Vite inlines file contents at build time.
// Frontend source.
const frontendRaw = import.meta.glob("../**/*.{ts,tsx,css,html}", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

// Backend source (relative paths escape the frontend dir — supported by Vite).
const backendRaw = import.meta.glob(
  "../../../backend/src/**/*.py",
  { query: "?raw", import: "default", eager: true }
) as Record<string, string>;

const docsRaw = import.meta.glob("../../../docs/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

interface FileEntry {
  key: string;
  display: string;
  group: "frontend" | "backend" | "docs";
  lang: string;
  content: string;
}

function extToLang(path: string): string {
  if (path.endsWith(".py")) return "python";
  if (path.endsWith(".tsx")) return "tsx";
  if (path.endsWith(".ts")) return "typescript";
  if (path.endsWith(".html")) return "html";
  if (path.endsWith(".css")) return "css";
  if (path.endsWith(".json")) return "json";
  if (path.endsWith(".md")) return "markdown";
  if (path.endsWith(".toml")) return "toml";
  if (path.endsWith(".yaml") || path.endsWith(".yml")) return "yaml";
  return "plaintext";
}

function normalizeFrontend(raw: string): string {
  return "frontend/src/" + raw.replace(/^\.\.\//, "");
}
function normalizeBackend(raw: string): string {
  return raw.replace(/^(\.\.\/)+/, "");
}
function normalizeDocs(raw: string): string {
  return raw.replace(/^(\.\.\/)+/, "");
}

function buildFiles(): FileEntry[] {
  const out: FileEntry[] = [];

  for (const [k, v] of Object.entries(frontendRaw)) {
    const display = normalizeFrontend(k);
    out.push({ key: display, display, group: "frontend", lang: extToLang(k), content: v });
  }
  for (const [k, v] of Object.entries(backendRaw)) {
    const display = normalizeBackend(k);
    out.push({ key: display, display, group: "backend", lang: extToLang(k), content: v });
  }
  for (const [k, v] of Object.entries(docsRaw)) {
    const display = normalizeDocs(k);
    out.push({ key: display, display, group: "docs", lang: extToLang(k), content: v });
  }

  out.sort((a, b) => {
    if (a.group !== b.group) {
      const rank = { backend: 0, frontend: 1, docs: 2 } as const;
      return rank[a.group] - rank[b.group];
    }
    return a.display.localeCompare(b.display);
  });
  return out;
}

export function SourceBrowser() {
  const files = useMemo(buildFiles, []);
  const [selected, setSelected] = useState<string>(files[0]?.key ?? "");
  const viewerRef = useRef<HTMLPreElement | null>(null);

  const current = files.find((f) => f.key === selected);

  useEffect(() => {
    if (viewerRef.current && current) {
      try {
        const result = hljs.highlight(current.content, {
          language: current.lang,
          ignoreIllegals: true,
        });
        viewerRef.current.innerHTML = result.value;
      } catch {
        viewerRef.current.textContent = current.content;
      }
    }
  }, [current]);

  const groups: Array<["backend" | "frontend" | "docs", string]> = [
    ["backend", "Backend (FastAPI)"],
    ["frontend", "Frontend (React + Vite)"],
    ["docs", "Docs"],
  ];

  return (
    <div>
      <h1>Source</h1>
      <ExplainBox>
        <ul>
          <li>
            In-page browser of the full PoC source. Click a file in the
            left pane, read the body on the right.
          </li>
          <li>
            Files are inlined at build time via Vite&apos;s <code>?raw</code>{" "}
            imports — no server round-trip when switching files.
          </li>
          <li>
            Same repo as the site — no GitHub link or screen-share needed to
            read any file. {files.length} files indexed.
          </li>
        </ul>
      </ExplainBox>

      <div className="source-list">
        <div className="files">
          {groups.map(([g, label]) => {
            const inGroup = files.filter((f) => f.group === g);
            if (inGroup.length === 0) return null;
            return (
              <div key={g}>
                <div
                  style={{
                    padding: "8px 12px",
                    fontSize: 11,
                    textTransform: "uppercase",
                    color: "var(--muted)",
                    background: "var(--panel-2)",
                    letterSpacing: 0.5,
                  }}
                >
                  {label}
                </div>
                {inGroup.map((f) => (
                  <button
                    key={f.key}
                    className={selected === f.key ? "active" : ""}
                    onClick={() => setSelected(f.key)}
                    title={f.key}
                  >
                    {f.display}
                  </button>
                ))}
              </div>
            );
          })}
        </div>
        <div className="viewer">
          {current ? (
            <>
              <div
                style={{
                  padding: "8px 12px",
                  borderBottom: "1px solid var(--border)",
                  fontSize: 12,
                  color: "var(--muted)",
                  fontFamily: "var(--mono)",
                }}
              >
                {current.display}{" "}
                <span style={{ marginLeft: 8 }}>
                  ({current.content.split("\n").length} lines · {current.lang})
                </span>
              </div>
              <pre>
                <code ref={viewerRef} className={`hljs language-${current.lang}`} />
              </pre>
            </>
          ) : (
            <p style={{ padding: 14 }} className="muted">
              No file selected.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
