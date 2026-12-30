import { ArrowRight, Copy, GitBranch, Keyboard, Terminal } from "lucide-react";

const siteBase = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
const docsBase = `${siteBase}/docs`;

// Captured by scripts/capture_readme_screenshots.mjs from real engine runs.
export function InspectorTour({ theme }: { theme: "light" | "dark" }) {
  return (
    <section id="inspector" className="signal-lab tour" aria-labelledby="tour-title">
      <div className="signal-header">
        <div>
          <p className="eyebrow">THE REAL THING / LOCAL INSPECTOR</p>
          <h2 id="tour-title">See what failed. Know what to run next.</h2>
          <p>
            <code>retrace serve</code> opens a read-only view of your own database:
            every run, attempt, checkpoint, and event, updated every second.
          </p>
        </div>
        <a href={`${docsBase}/api/#inspector-api`}>
          Inspector guide <ArrowRight size={15} />
        </a>
      </div>
      <a className="tour-shot" href={`${docsBase}/assets/inspector-${theme}.png`}>
        <img
          src={`${docsBase}/assets/inspector-${theme}.png`}
          width="1440"
          height="1130"
          loading="lazy"
          alt="Retrace inspector showing a failed order-settlement run, its dependency graph, and the suggested retry commands"
        />
      </a>
      <div className="tour-notes">
        <div>
          <Copy size={18} />
          <span><strong>Suggested next step</strong><small>Failed, waiting, paused, and interrupted runs show the recovery command to copy. The inspector never runs it for you.</small></span>
        </div>
        <div>
          <GitBranch size={18} />
          <span><strong>Inputs, signals, and timing</strong><small>Read the run input and signal payloads, and see how long each step took and how often it was tried.</small></span>
        </div>
        <div>
          <Keyboard size={18} />
          <span><strong>Light, dark, and keyboard</strong><small>Follows your system theme. Press / to search, and j or k to move between runs.</small></span>
        </div>
      </div>
      <div className="terminal tour-terminal">
        <div className="terminal-heading">
          <span><Terminal size={15} /> OR STAY IN THE TERMINAL</span>
        </div>
        <pre tabIndex={0} aria-label="Example terminal output">{`$ retrace inspect orders-2041 --format table
orders-2041
order-settlement v1 - failed - 1.3s

STEP          STATUS     ATTEMPTS  LAST ATTEMPT  DETAIL
extract       succeeded  1         0.1s
validate      succeeded  1         0.1s
charge_cards  failed     3         0.2s          ConnectionError: payments sandbox returned 503 Service Unavailable
tax           succeeded  1         0.3s
receipts      blocked    0         -
report        blocked    0         -

$ retrace events orders-2041 --follow     # stream until it finishes
$ retrace graph --run orders-2041         # Mermaid diagram for a pull request`}</pre>
      </div>
      <p className="signal-footnote">
        Real screenshot and output from sample workflows run by the Python engine.
      </p>
    </section>
  );
}
