// /lab, the Kiro Lab (CR-01 tasks 42.1 and 42.2; CR1-R45.1 to CR1-R45.4, CR1-R25.1, Addendum 15.14 D6). Public showcase page:
// no session is needed (edge-guard.ts) and the layout shows the showcase chrome (SHOWCASE_PATHS). UNVERIFIED: Next.js is not
// installed here.
// How Kiro built the product is read from the repository files on each request (src/views/lab.ts): the specs with their
// counts, the steering files, hooks H1 to H10, the build-time MCP servers, the App's MCP server and its tools, the Kiro power,
// the custom agents and the build log, each linked to the file on GitHub. The phone-frame Expo preview is built from
// Sample_Data. Nothing here opens the database, so the page renders with Postgres stopped; only the privacy check's button
// (components/lab/mcp-run.tsx, POST /api/lab/mcp-run) needs it.
import type { ReactNode } from "react";
import "../../styles/pages/lab.css";
import { logFailure } from "../../src/web-log.ts";
import { labExpoPreview, loadLabFacts, specsHeading, type HookFacts, type LabFacts } from "../../src/views/lab.ts";
import { LAB_PROMPT, WITHDRAWN_NOTE } from "../../src/views/lab-mcp.ts";
import { McpRun } from "../../components/lab/mcp-run.tsx";
import { ExpoPreview } from "../../components/lab/expo-preview.tsx";

export const dynamic = "force-dynamic";
export const metadata = { title: "Kiro Lab · ActionPotential" };

const LEDE =
  "Every part below is a file in the repository, counted when this page opens: the specs Kiro built from, the rules and checks it worked under, and the MCP server and power it can use. The privacy check runs the power's prompt against a sandbox workspace built from sample data.";

const SECTIONS = [
  { id: "privacy-check", label: "Privacy check" },
  { id: "specs", label: "Specs" },
  { id: "steering", label: "Steering" },
  { id: "hooks", label: "Hooks" },
  { id: "mcp", label: "MCP servers" },
  { id: "power", label: "Power" },
  { id: "agents", label: "Agents" },
  { id: "build-log", label: "Build log" },
] as const;

const TRIGGER_WORDS: Record<string, string> = {
  PostFileSave: "File saved",
  PostFileCreate: "File created",
  PreToolUse: "Before a tool runs",
  PostTaskExec: "After a spec task",
};

const INCLUSION_WORDS: Record<string, { text: string; tone: string }> = {
  always: { text: "Always included", tone: "pill leaf" },
  fileMatch: { text: "When a matching file is open", tone: "pill glass" },
  manual: { text: "When asked by name", tone: "pill plum" },
};

const n = (v: number): string => v.toLocaleString("en-IN");

function Ext({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  return (
    <a href={href} className={className} rel="noopener noreferrer">
      {children}
    </a>
  );
}

function Header() {
  return (
    <header className="klab-head">
      <div className="klab-head-text">
        <p className="kicker">Kiro Lab</p>
        <h1>How Kiro built ActionPotential, and what its MCP server sees</h1>
        <p className="klab-lede">{LEDE}</p>
        <nav className="flex-wrap klab-jump" aria-label="Sections on this page">
          {SECTIONS.map((s) => (
            <a key={s.id} className="chip" href={`#${s.id}`}>
              {s.label}
            </a>
          ))}
        </nav>
      </div>
      <span className="sim-tag">Simulated offline queue and MCP</span>
    </header>
  );
}

function Specs({ facts }: { facts: LabFacts }) {
  return (
    <section id="specs" className="card pad-lg klab-section" aria-labelledby="klab-specs-h">
      <div className="klab-section-head">
        <p className="kicker">Spec-driven build</p>
        <h2 id="klab-specs-h">{specsHeading(facts.specs.length)}</h2>
        <p>Every task names the requirement ids it serves, and the tests cite the same ids. Tasks are ticked in tasks.md as they are done.</p>
      </div>
      <ol className="klab-flow" aria-label="The order of the spec files">
        <li>
          <code>requirements.md</code>
        </li>
        <li>
          <code>design.md</code>
        </li>
        <li>
          <code>tasks.md</code>
        </li>
      </ol>
      <div className="klab-specs">
        {facts.specs.map((s) => (
          <article key={s.key} className="card pad tint-bg2 klab-spec" data-spec={s.key} aria-labelledby={`klab-spec-${s.key}`}>
            <h3 id={`klab-spec-${s.key}`}>
              <Ext href={s.dirHref}>{s.title}</Ext>
            </h3>
            <div className="klab-kpis">
              <div className="kpi">
                <span className="kpi-value" data-count="requirements">
                  {n(s.requirements)}
                </span>
                <span className="kpi-label">Requirements</span>
              </div>
              <div className="kpi">
                <span className="kpi-value" data-count="criteria">
                  {n(s.criteria)}
                </span>
                <span className="kpi-label">Acceptance criteria</span>
              </div>
              <div className="kpi">
                <span className="kpi-value" data-count="properties">
                  {n(s.properties)}
                </span>
                <span className="kpi-label">Correctness properties</span>
              </div>
              <div className="kpi">
                <span className="kpi-value" data-count="tasks">
                  {n(s.tasksDone)} of {n(s.tasks)}
                </span>
                <span className="kpi-label">Tasks done</span>
              </div>
              {/* CR-02's tasks have no sub-tasks, so its card shows none rather than "0 of 0". */}
              {s.subTasks > 0 ? (
                <div className="kpi">
                  <span className="kpi-value" data-count="sub-tasks">
                    {n(s.subTasksDone)} of {n(s.subTasks)}
                  </span>
                  <span className="kpi-label">Sub-tasks done</span>
                </div>
              ) : null}
            </div>
            <p className="small muted">
              {n(s.designSections)} design sections.{s.workflow ? ` Kiro workflow: ${s.workflow}.` : ""}
            </p>
            <ul className="klab-files" aria-label={`${s.title}: files`}>
              {s.files.map((f) => (
                <li key={f.path}>
                  <Ext href={f.href}>{f.label}</Ext>
                </li>
              ))}
            </ul>
            {s.missing.length > 0 ? (
              <p className="small" role="note">
                Not in this build, so counted as 0: {s.missing.join(", ")}. The links open the files on GitHub.
              </p>
            ) : null}
          </article>
        ))}
      </div>
    </section>
  );
}

function Steering({ facts }: { facts: LabFacts }) {
  return (
    <section id="steering" className="card pad-lg klab-section" aria-labelledby="klab-steering-h">
      <div className="klab-section-head">
        <p className="kicker">Steering</p>
        <h2 id="klab-steering-h">{n(facts.steering.length)} steering files Kiro reads while it works</h2>
        <p>Some are always in Kiro&apos;s context; others join when a matching file is open, or when asked for by name.</p>
      </div>
      <ul className="klab-items">
        {facts.steering.map((s) => {
          const inc = INCLUSION_WORDS[s.inclusion] ?? { text: s.inclusion, tone: "pill plum" };
          return (
            <li key={s.file} className="card pad tint-bg2 klab-item" data-steering={s.file}>
              <div className="klab-item-head">
                <Ext href={s.link.href}>{s.file}</Ext>
                <span className={inc.tone}>{inc.text}</span>
              </div>
              <p className="small">
                <strong>{s.title}.</strong> {s.does}
              </p>
              {s.patterns.length > 0 ? (
                <p className="small muted">
                  Matches <code>{s.patterns.join(", ")}</code>
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function HookRow({ h }: { h: HookFacts }) {
  return (
    <tr data-hook={h.id}>
      <th scope="row" data-label="Hook">
        <Ext href={h.link.href}>{h.name}</Ext>
      </th>
      <td data-label="Trigger">
        {TRIGGER_WORDS[h.trigger] ?? h.trigger} <span className="mono small muted">{h.trigger}</span>
      </td>
      <td data-label="Matches">{h.matcher ? <code>{h.matcher}</code> : "Every event"}</td>
      <td data-label="Runs">{h.script ? <Ext href={h.script.href}>{h.script.path}</Ext> : <code>{h.command}</code>}</td>
      <td data-label="What it does">{h.does}</td>
    </tr>
  );
}

function Hooks({ facts }: { facts: LabFacts }) {
  return (
    <section id="hooks" className="card pad-lg klab-section" aria-labelledby="klab-hooks-h">
      <div className="klab-section-head">
        <p className="kicker">Agent hooks</p>
        <h2 id="klab-hooks-h">Hooks H1 to H{facts.hooks.length}: the checks that run as Kiro edits</h2>
        <p>Each hook file names its trigger and the files it matches, and runs one Node script, so the same command works on every system.</p>
      </div>
      <div className="klab-table-wrap">
        <table className="klab-table">
          <caption className="visually-hidden">The agent hooks, with the trigger, the files matched, the script run and what each does</caption>
          <thead>
            <tr>
              <th scope="col">Hook</th>
              <th scope="col">Trigger</th>
              <th scope="col">Matches</th>
              <th scope="col">Runs</th>
              <th scope="col">What it does</th>
            </tr>
          </thead>
          <tbody>
            {facts.hooks.map((h) => (
              <HookRow key={h.id} h={h} />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Mcp({ facts }: { facts: LabFacts }) {
  return (
    <section id="mcp" className="card pad-lg klab-section" aria-labelledby="klab-mcp-h">
      <div className="klab-section-head">
        <p className="kicker">MCP servers</p>
        <h2 id="klab-mcp-h">The servers Kiro uses to build, and the one the App gives Kiro</h2>
        <p>
          <Ext href={facts.mcpConfig.href}>{facts.mcpConfig.path}</Ext> configures {n(facts.buildServers.length)} build-time servers. Every key in it is an environment reference, never a value.
        </p>
      </div>
      <div className="klab-table-wrap">
        <table className="klab-table">
          <caption className="visually-hidden">Build-time MCP servers</caption>
          <thead>
            <tr>
              <th scope="col">Server</th>
              <th scope="col">Started with</th>
              <th scope="col">What it is for</th>
            </tr>
          </thead>
          <tbody>
            {facts.buildServers.map((s) => (
              <tr key={s.name} data-server={s.name}>
                <th scope="row" data-label="Server">
                  <code>{s.name}</code>
                </th>
                <td data-label="Started with">
                  <code>
                    {s.command} {s.pkg}
                  </code>
                  {s.envRefs.length > 0 ? <span className="small muted"> · reads {s.envRefs.join(", ")}</span> : null}
                  {s.allowedHosts.length > 0 ? <span className="small muted"> · {n(s.allowedHosts.length)} allowed hosts</span> : null}
                </td>
                <td data-label="What it is for">{s.does}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="klab-section-head">
        <h3>The ActionPotential MCP server: {n(facts.tools.length)} tools, read and draft only</h3>
        <p>Each tool calls the same module the App&apos;s pages call, inside one workspace&apos;s row-level security. Approving, handing over, sending, withdrawing and deleting stay clicks in the App.</p>
      </div>
      <dl className="klab-tools">
        {facts.tools.map((t) => (
          <div key={t.name} data-tool={t.name}>
            <dt>{t.name}</dt>
            <dd className="small">{t.description}</dd>
          </div>
        ))}
      </dl>
      <ul className="klab-files" aria-label="The MCP server's files">
        {facts.serverFiles.map((f) => (
          <li key={f.path}>
            <Ext href={f.href}>{f.label}</Ext>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Power({ facts }: { facts: LabFacts }) {
  const p = facts.power;
  return (
    <section id="power" className="card pad-lg klab-section" aria-labelledby="klab-power-h">
      <div className="klab-section-head">
        <p className="kicker">Kiro power</p>
        <h2 id="klab-power-h">
          The <code>{p.name || "power"}</code> power{p.version ? `, version ${p.version}` : ""}
        </h2>
        <p>{p.description}</p>
      </div>
      {p.servers.map((s) => (
        <p key={s.name} className="small">
          Starts <code>{s.name}</code> with <code>{s.command}</code>
          {s.envRefs.length > 0 ? `, with ${s.envRefs.join(", ")} from the environment.` : "."}
        </p>
      ))}
      <ul className="klab-items" aria-label="The power's skills">
        {p.skills.map((s) => (
          <li key={s.name} className="card pad tint-bg2 klab-item" data-skill={s.name}>
            <div className="klab-item-head">
              <Ext href={s.link.href}>{s.name}</Ext>
              <span className="pill coral">Skill</span>
            </div>
            <p className="small">{s.description}</p>
          </li>
        ))}
      </ul>
      <ul className="klab-files" aria-label="The power's files">
        {p.files.map((f) => (
          <li key={f.path}>
            <Ext href={f.href}>{f.label}</Ext>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Agents({ facts }: { facts: LabFacts }) {
  return (
    <section id="agents" className="card pad-lg klab-section" aria-labelledby="klab-agents-h">
      <div className="klab-section-head">
        <p className="kicker">Custom agents</p>
        <h2 id="klab-agents-h">{n(facts.agents.length)} custom agents, each with its own tools and steering</h2>
      </div>
      <ul className="klab-items">
        {facts.agents.map((a) => (
          <li key={a.name} className="card pad tint-bg2 klab-item" data-agent={a.name}>
            <div className="klab-item-head">
              <Ext href={a.link.href}>{a.name}</Ext>
            </div>
            <p className="small">{a.description}</p>
            <p className="small muted">
              Tools: {a.tools.join(", ") || "none listed"}. Steering: {a.resources.join(", ") || "none"}.
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function BuildLog({ facts }: { facts: LabFacts }) {
  return (
    <section id="build-log" className="card pad-lg klab-section" aria-labelledby="klab-log-h">
      <div className="klab-section-head">
        <p className="kicker">Build log</p>
        <h2 id="klab-log-h">
          <span data-count="build-log">{n(facts.buildLog.entries)}</span> build log entries
        </h2>
        <p>One entry per task or session: what it produced, the requirement ids it served, and the tests that ran or did not run, with the reason. Hook H10 asks for an entry after each task.</p>
      </div>
      <ul className="klab-files" aria-label="The build log and the Kiro usage page">
        <li>
          <Ext href={facts.buildLog.link.href}>{facts.buildLog.link.path}</Ext>
        </li>
        <li>
          <a href={facts.buildLog.docsHref}>Build log in the App</a>
        </li>
        <li>
          <a href={facts.usageDoc.docsHref}>How Kiro built ActionPotential (docs page)</a>
        </li>
        <li>
          <Ext href={facts.readme.href}>{facts.readme.label}</Ext>
        </li>
      </ul>
    </section>
  );
}

export default function LabPage() {
  let facts: LabFacts | null = null;
  try {
    facts = loadLabFacts();
  } catch (e) {
    logFailure("/lab", e);
  }
  const preview = labExpoPreview();
  return (
    <main className="ap-wrap klab-page">
      <Header />

      <div className="grid2 klab-top">
        <section id="privacy-check" className="card pad-lg seam-card klab-privacy" aria-labelledby="klab-privacy-h">
          <div className="klab-privacy-head">
            <div>
              <p className="kicker">Kiro integration and privacy check</p>
              <h2 id="klab-privacy-h">What the Kiro power receives through MCP, with personal data removed</h2>
            </div>
          </div>
          <McpRun prompt={LAB_PROMPT} note={WITHDRAWN_NOTE} />
        </section>

        <section className="klab-preview" aria-labelledby="klab-preview-h">
          <h2 id="klab-preview-h" className="visually-hidden">
            Expo Mode in a phone frame
          </h2>
          <span className="sim-tag">Preview with sample data</span>
          <ExpoPreview data={preview} />
        </section>
      </div>

      {facts ? (
        <>
          <Specs facts={facts} />
          <Steering facts={facts} />
          <Hooks facts={facts} />
          <Mcp facts={facts} />
          <Power facts={facts} />
          <Agents facts={facts} />
          <BuildLog facts={facts} />
        </>
      ) : (
        <p role="alert" className="card pad tint-coral">
          The list of Kiro files could not be read right now. Nothing was changed. Try again in a moment.
        </p>
      )}
    </main>
  );
}
