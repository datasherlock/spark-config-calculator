# Spark Config Calculator

Size Spark executors for a YARN or Kubernetes cluster. Describe the cluster, and the page works out
executor cores, memory and count. Every number comes with its reason and the line of the Apache Spark
documentation behind it.

Checked against the Apache Spark 4.3.0 documentation, the Apache Hadoop documentation for YARN, the
Kubernetes documentation, and the Google Cloud documentation for Managed Service for Apache Spark.

## What it does

The page is one screen. Across the top, your cluster and job as one sentence, and the answer beside
it. Below, a live picture of the layout, and the details that explain it.

- **Asks in one sentence.** "On YARN, 10 nodes of 16 cores · 64 GB run a Scala, Java or SQL job that
  reads how much data?" Each value in the sentence is a button that opens its control. The full list of
  inputs is a drawer one click away. "Keep open" docks it beside the picture, and that choice is
  remembered on your device.
- **Shows how the answer was worked out.** The details open on five steps with your numbers: what a
  node offers, executors per node, the container, the heap, the count. Click a step to see the inputs
  that move it and the documentation behind it.

- **Shows the layout as a picture.** One node with its executors, and one executor with its memory:
  heap, execution, storage, your objects, reserved and overhead. Every box is sized by the numbers and
  resizes as you change an input.
- **Tells the whole truth beside the answer.** Under the three numbers, one line says how many warnings
  there are, how many facts about the cluster the tool had to assume, and how the executor count adds
  up. Each item opens the place where you can act on it.
- **Explains any part on click.** Click a box to see what it is, the arithmetic behind its size, the
  settings that control it, and the quote and link that support it. Where the documentation is silent,
  the page says so.
- **Checks the workload against the layout.** With a data size, it shows whether the largest task fits
  in its share of memory, whether cached data fits, and how many rounds of tasks the read takes. It
  gives a time only from a task time you measured, and never a made-up chance of failure.
- **Starts from an example.** Three example jobs in one click: a 500 GB ETL job with a skewed join, a
  PySpark job, and a small 5 GB job. An example sets only the job's own values and keeps your cluster.
  What it set is tinted for a moment and named as chips on the workload card. Undo takes you back.
- **Knows three platforms.** Google Cloud (Managed Service for Apache Spark on clusters, formerly
  Dataproc), any other YARN cluster, and Kubernetes. On Google Cloud it applies that platform's defaults
  and marks what is fixed when the cluster is created.
- **Sizes executors to fill the nodes.** It applies Spark's own container rule: heap + non-heap overhead
  + off-heap + PySpark memory. On YARN it also applies the container rounding step.
- **Leaves room for the driver.** In cluster mode the driver takes a container. In client mode on YARN
  the Application Master takes a small one. When shrinking every executor a little keeps a seat for one
  more on that node, the tool does that.
- **Explains its own words.** Spark terms in any explanation are links. Each opens a card with the
  meaning in plain words, a small diagram, the value in your layout and the sources.
- **Flags risks on the picture, with a one-click fix.** Heaps of 32 GB and above, idle cores, Python on
  YARN with the default overhead, tasks that may not fit in memory.
- **Undo, redo, compare.** Undo and redo any change (`Ctrl+Z`, `Ctrl+Shift+Z`). Save up to four
  scenarios, see live differences against one of them, or open them side by side.
- **Copy and run.** `spark-submit`, `spark-defaults.conf`, and `gcloud` for Google Cloud. Warnings and
  their fixes are repeated above the commands. Settings of the cluster have their own tab, and values
  the tool assumed are written there only if you ask, and marked.
- **Steps through autoscaling on Google Cloud.** The Autoscaling button opens a simulator that applies
  an autoscaling policy to the plan, one evaluation at a time, with the arithmetic and the Google Cloud
  documentation line behind each step. Times are lower bounds, not a forecast of how long a job runs.
- **Share.** The link in the address bar always reopens the exact setup, and the browser tab carries
  the answer. "Copy summary", beside "Copy link", copies three lines: the cluster, the answer with its
  warnings, and the link.

## Run it

There is no build step and no dependency. It is one HTML file, two stylesheets and a few JavaScript
modules. Serve the folder with any static server:

```bash
python3 -m http.server 8080
# open http://localhost:8080
```

Opening `index.html` straight from disk does not work, because browsers block JavaScript modules on
`file://` pages.

## Host it

The live page is at <https://datasherlock.github.io/spark-config-calculator/>.

Any static host works. For GitHub Pages: **Settings → Pages → Deploy from a branch → `main`, `/ (root)`**.

To place it inside another page, add `?embed` to hide the name and footer. Give the frame at least
900 by 720 pixels so the picture and the details sit side by side:

```html
<iframe src="https://<your-host>/spark-config-calculator/?embed" style="width:100%;height:760px;border:0"></iframe>
```

## Check it

```bash
npm test                 # node --test, 154 tests: the sizing maths, the reasons, commands, undo, share links,
                         # the sentence, the worked answer, the summary, the autoscaling simulator
npm run typecheck        # TypeScript checks the JSDoc types (downloads typescript on first run)
npm run verify-sources   # fetches every linked page and confirms each quote is still there
```

Run `verify-sources` after changing `SPARK_VERSION` in `js/sources.js`. It fails when a quote or an
anchor no longer exists, so the reasons shown in the app cannot drift from the documentation.

## Layout

| File | Purpose |
| --- | --- |
| `js/engine.js` | The sizing maths. Pure functions, no page access. |
| `js/sources.js` | Every quote and link the app cites, in four tiers: Spark, Hadoop, Kubernetes and Google Cloud documentation, plus source code where the documentation is silent. |
| `js/explain.js` | Settings, their reasons, and the checks. |
| `js/fields.js` | One description of every input: label, limits, help, sources. |
| `js/export.js` | The commands. |
| `js/store.js` | Undo and redo, share links, saved scenarios. |
| `js/parts.js` | What each part of the picture is and why it has its size. |
| `js/stage.js` | The picture: workload fit, node, executor. |
| `js/lead.js` | The band across the top: the sentence with its blanks, the answer, the status line. |
| `js/summary.js` | The sentence, the five steps behind the answer, the status line, the tab title and the summary to share. Pure. |
| `js/examples.js` | The three example jobs. |
| `js/autoscale.js`, `js/autoscale-sources.js` | The autoscaling simulator: the maths, and the Google Cloud quotes it cites. Pure. |
| `js/autoscale-view.js`, `autoscale.css` | The autoscaling dialog and its styles. |
| `js/glossary.js` | Plain-words meanings of the Spark terms, and how they are found in a sentence. |
| `js/glossary-view.js`, `js/terms-link.js` | The term card with its diagrams, and the links to it. |
| `js/form.js`, `js/inspector.js`, `js/toolbar.js`, `js/scenarios.js`, `js/commands.js`, `js/compare.js`, `js/sources-view.js` | The other views. |
| `js/model.js` | The shape of what the views draw, and the actions they may trigger. |
| `js/app.js` | Wires state, views and the browser together. |
| `tests/` | Tests for everything that does not need a browser. |
| `tools/verify-sources.mjs` | The documentation check. |

## Limits

The numbers are a sound first run, not a guarantee. How much memory a job needs depends on its data and
its queries. The Spark documentation's own advice is to measure: cache a sample and read its size on the
Storage page of the Spark UI.

## License

MIT. See [LICENSE](LICENSE).

Built by [Jerome Rajan](https://www.jeromerajan.com). An independent tool, not affiliated with the Apache
Software Foundation. Apache Spark is a trademark of the Apache Software Foundation.
