# Spark Config Calculator

Size Apache Spark executors for YARN, Google Cloud Managed Service for Apache Spark (formerly Dataproc), and Kubernetes. Describe your cluster and job in one sentence, and the page calculates executor cores, heap, container size, and count, with the arithmetic and the exact line of documentation behind every number.

**Live app:** <https://datasherlock.github.io/spark-config-calculator/>  
**Standalone Google Cloud Autoscaling Simulator:** <https://datasherlock.github.io/spark-config-calculator/autoscale.html>

Checked against Apache Spark 4.3.0, Apache Hadoop 3.4.2 (YARN), Kubernetes, and Google Cloud Managed Service for Apache Spark documentation (144 verbatim quotes verified automatically by `npm run verify-sources`, plus 11 explicit notes where the documentation is silent).

<p>
  <a href="https://datasherlock.github.io/spark-config-calculator/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="assets/preview-dark.png" />
      <source media="(prefers-color-scheme: light)" srcset="assets/preview-light.png" />
      <img
        src="assets/preview-light.png"
        alt="Spark Config Calculator showing a live node and executor memory layout alongside a 5-step worked derivation"
        width="100%"
      />
    </picture>
  </a>
</p>

## Why this is different

Most Spark sizing calculators repeat rules of thumb that are not in the documentation. This tool is built around four rules:

- **Every number cites its source.** Click any box, setting, or step to read the verbatim documentation quote and open the linked section. When the documentation gives no rule, the page says so instead of inventing one.
- **No cargo-cult defaults.** Left out on purpose: "always 5 cores per executor", "always reserve 1 core for the OS", copying executor memory to the driver, outdated G1GC/AQE toggles (already defaults since Spark 4.0 and 3.2), and made-up OOM probabilities.
- **Models real scheduler behaviour.** Applies Spark's full container rule (heap + non-heap overhead + off-heap + PySpark memory), YARN container step rounding, `DefaultResourceCalculator` vs `DominantResourceCalculator`, driver/Application Master placement, and step-by-step Google Cloud autoscaling evaluation.
- **Zero build step, zero runtime dependencies.** Plain HTML, CSS, and ES modules running 100% client-side, with the entire configuration stored in the URL hash.

## What it does

The page fits on one screen: your cluster and job as one editable sentence across the top with the answer beside it, and a live layout picture next to the worked explanation below.

- **Asks in one sentence.** "On YARN, 10 nodes of 16 cores · 64 GB run a Scala, Java or SQL job that reads how much data?" Every value in the sentence is a button that opens its control. The full list of 35 inputs sits one click away in a drawer that can be docked beside the picture.
- **Shows how the answer was worked out.** The details open on five steps with your live numbers: what a node offers, executors per node, the container, the heap, and the count. Hovering a step highlights the matching part of the diagram; clicking reveals the inputs and documentation behind it.
- **Draws the live layout.** One worker node with its executors, and one executor with its memory breakdown: JVM heap (execution, storage, your objects, reserved) and non-heap regions (overhead, off-heap, Python). Every box scales proportionally as inputs change.
- **Tells the whole truth beside the answer.** Under the three headline numbers, one status line shows active warnings, how many cluster facts were assumed, and how the executor count splits across nodes (including the driver or Application Master node).
- **Explains any part on click.** Click any region of the diagram to see what it is, the arithmetic behind its size, the settings that control it, and the supporting documentation quote and link.
- **Checks the workload against the layout.** Enter a data size to see whether the largest partition fits in its guaranteed and maximum task memory share, whether cached data fits, and how many rounds of tasks the read takes. It reports a duration only from a task time you measured.
- **Starts from an example.** Three one-click example jobs (a 500 GB ETL job with a skewed join, a 100 GB PySpark job, and a small 5 GB job) set only the job inputs while keeping your cluster. Changed controls highlight briefly and can be undone.
- **Knows three platforms.** YARN, Google Cloud Managed Service for Apache Spark on clusters, and Kubernetes. Switching platforms applies that platform's defaults and marks settings that are fixed at cluster creation.
- **Explains its own words.** Spark terms inside explanations link to interactive cards covering 23 concepts in plain English, each with a small diagram, your live value, and sources.
- **Flags risks with one-click fixes.** Catches heaps of 32 GB and above, idle cores, Python on YARN with default overhead, skewed tasks that spill or OOM, and YARN CPU oversubscription.
- **Undo, redo, compare.** Undo and redo any change (`Ctrl+Z` / `Cmd+Z`, `Ctrl+Shift+Z` / `Cmd+Shift+Z`). Save up to four scenarios, view live deltas against a baseline, or compare them side by side.
- **Copy and run.** Generates copy-ready `spark-submit`, `spark-defaults.conf`, `gcloud` job/cluster commands, and YARN XML cluster settings. Active warnings and one-click fixes appear above the code, and copied commands carry warnings as comment lines.
- **Paste and audit an existing config.** Click **Paste config** to drop in an existing `spark-submit` command, `gcloud dataproc jobs submit` command, `spark-defaults.conf`, Airflow/Python/JSON dictionary, or Spark-on-Kubernetes YAML snippet. The parser maps recognized flags into the calculator, flags config-level anti-patterns with doc quotes (such as dynamic allocation without shuffle tracking or external shuffle service), and lists any unmodeled keys instead of silently dropping them.
- **Steps through autoscaling on Google Cloud.** The Autoscaling button opens an interactive simulator modal that applies a Google Cloud autoscaling policy one cooldown evaluation at a time, with the exact arithmetic and documentation quote behind each step (plus an **Open full page** link to the standalone [autoscale.html](https://datasherlock.github.io/spark-config-calculator/autoscale.html) page built from the same component). Times are lower bounds, not run-time forecasts.
- **Share.** The URL hash always reopens the exact setup, and the browser tab title carries the answer. **Copy link** copies a clean canonical URL; **Copy summary** (in the menu beside it) copies three lines for chat or tickets: cluster, plan with warnings, and link.

## Run locally

There is no build step and no install step. Serve the directory with any static HTTP server:

```bash
python3 -m http.server 8080
# or: npm start
# open http://localhost:8080
```

Opening `index.html` directly via `file://` does not work because browsers block ES module imports on local file URLs.

## Host & embed

The live site is hosted on GitHub Pages at <https://datasherlock.github.io/spark-config-calculator/>.

Any static host works. For GitHub Pages: **Settings -> Pages -> Deploy from a branch -> `main`, `/ (root)`**.

To embed the calculator inside another page, append `?embed` to hide the brand header and footer. Give the frame at least 900 by 720 pixels so the picture and details sit side by side:

```html
<iframe
  src="https://datasherlock.github.io/spark-config-calculator/?embed"
  title="Spark Config Calculator"
  loading="lazy"
  style="width:100%;height:760px;border:0"
></iframe>
```

If self-hosting, replace the origin with your own host.

## Verify

```bash
npm test                 # node --test: 174 unit tests across 6 files (maths, checks, commands, config import, undo, share links, summaries, autoscaling)
npm run typecheck        # TypeScript checks all JSDoc types across js/ (downloads typescript on first run)
npm run verify-sources   # fetches every cited documentation page and verifies all 144 quotes and #anchors
```

Run `npm run verify-sources` after changing `SPARK_VERSION` or `HADOOP_VERSION` in `js/sources.js`. It exits non-zero if any quote or anchor drifts from the upstream documentation.

## Layout

| File | Purpose |
| --- | --- |
| `index.html`, `autoscale.html` | Main calculator page shell and standalone Google Cloud Autoscaling Simulator page shell (sharing the same engine, styles, and UI workbench). |
| `styles.css`, `autoscale.css` | Light and dark theme tokens, single-screen layout, diagram styles, and autoscaling dialog styles. |
| `js/engine.js` | Sizing maths for YARN, Google Cloud, and Kubernetes. Pure functions, no DOM access. |
| `js/sources.js` | Every quote and link the app cites (Spark 4.3.0, Hadoop 3.4.2, Kubernetes, Google Cloud, source code, and explicit "not in the docs" notes). |
| `js/explain.js` | Spark settings, their plain-English reasons, and risk checks with one-click fixes. |
| `js/advice.js` | Recommends YARN `DefaultResourceCalculator` vs `DominantResourceCalculator` from workload traits. Pure. |
| `js/fields.js` | Single description of all 35 inputs: label, limits, sanitization, help, and sources. |
| `js/export.js` | Copy-ready `spark-submit`, `spark-defaults.conf`, `gcloud`, and YARN XML commands. Pure. |
| `js/import.js`, `js/import-view.js` | Client-side parser, config-level audit checks, and "Paste config" dialog for `spark-submit`, `gcloud`, `spark-defaults.conf`, dicts, and K8s YAML. |
| `js/store.js` | Undo and redo history, URL hash share links, and saved scenarios. Pure. |
| `js/format.js` | Number, byte-size, JVM memory string, and duration formatting helpers. Pure. |
| `js/dom.js` | Lightweight DOM builder, inline SVG icons, number tweening, reconciliation, and segmented controls. |
| `js/flash.js` | Brief change-highlight pulse with `prefers-reduced-motion` fallback. |
| `js/parts.js` | What each clickable region of the diagram is and why it has its size. |
| `js/stage.js` | The live diagram: workload fit gauges, worker node layout, and executor memory breakdown. |
| `js/lead.js` | Top band: editable sentence, hero executor answer, utilization meters, and status line. |
| `js/summary.js` | Sentence parts, five-step worked answer, status line, tab title, and three-line share summary. Pure. |
| `js/examples.js` | The three one-click example jobs. Pure. |
| `js/autoscale.js`, `js/autoscale-sources.js` | Google Cloud autoscaling simulator maths and 42 verified documentation citations. Pure. |
| `js/autoscale-view.js`, `js/autoscale-page.js` | Shared autoscaling workbench UI (used by both the modal dialog and `autoscale.html`), timeline chart, step-by-step arithmetic, and standalone URL hash wiring. |
| `js/glossary.js`, `js/glossary-view.js`, `js/terms-link.js` | 23 plain-English Spark terms, inline term links, and interactive term cards with mini diagrams. |
| `js/form.js`, `js/inspector.js`, `js/toolbar.js`, `js/scenarios.js`, `js/commands.js`, `js/compare.js`, `js/sources-view.js` | Input drawer, details and checks panel, top toolbar, scenarios menu, commands dialog, side-by-side compare, and source popovers. |
| `js/model.js` | Shared view-model and action type definitions checked by TypeScript JSDoc. |
| `js/app.js` | Wires state, views, keyboard shortcuts, theme switching, URL hash sync, and error handling. |
| `assets/` | SVG and PNG favicons, Apple touch icon, social preview card (`og-image.png`), and README preview screenshots. |
| `tests/` | 174 unit tests across 6 files (`engine.test.js`, `explain.test.js`, `app-logic.test.js`, `autoscale.test.js`, `summary.test.js`, `import.test.js`) for everything that runs without a browser. |
| `tools/verify-sources.mjs` | Live documentation quote and anchor verification script. |

## Limits

These numbers are a sound starting point, not a guarantee. Actual memory demand depends on your data shape and queries. The Spark documentation's own advice is to measure: cache a sample and read its size on the Storage tab of the Spark UI, then refine from observed metrics.

## License & Credits

MIT License. See [LICENSE](LICENSE).

Built by [Jerome Rajan](https://www.jeromerajan.com). An independent open-source tool, not affiliated with the Apache Software Foundation. Apache Spark is a trademark of the Apache Software Foundation.
