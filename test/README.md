# Tests

```sh
pnpm install
pnpm test                                               # everything
node --test test/webview.test.js                        # one file
node --test --test-name-pattern="bold" "test/*.test.js" # the tests with this name
```

`pnpm test` compiles the extension first. When you run `node --test` yourself after a change in `src/`, run `pnpm exec tsc -p ./` before.

## How they work

The tests use the [test runner of Node.js](https://nodejs.org/api/test.html). Node runs each `*.test.js` file in its own process, several at the same time.

- **Tests of the editor** build the real code of `media-src` and open it in a headless browser, without VS Code. Each test has its own page, and the tests of a file share one browser. The pages come from a small local server, in `webview.js`, that also gives the files that Vditor loads from a CDN: the browser reaches nothing else on the network. When the network of the computer changes, Chrome drops some requests, even to this server: `webview.js` then gives the file to the page itself. The browser only starts with the first test that needs it.
- **Tests of the extension** run the compiled code of `out/` with a fake `vscode` module, without a browser.

The browser is the Chromium of Playwright when it is installed on Linux, or else Chrome or Edge. Without any of them, the tests that need a browser are skipped: check the number of skipped tests at the end.

The shared code is in `helpers/`:

| File | Use |
| --- | --- |
| `in-editor.js` | Runs a test in its own editor |
| `in-diff.js` | Runs a test in the two sides of a diff |
| `webview.js` | Builds the editor, serves it and opens it in the browser |
| `extension-host.js` | Runs the extension with a fake `vscode` module |
| `html.js` | Helpers for the HTML tests |
| `browser-slots.js` | Limits how many browsers run at the same time |
| `time.js` | Measures the processor time of a function |
| `lute.js` | Counts what the editor converts |
| `failures.js` | Keeps why a test failed |

## Number of browsers: `TEST_BROWSERS`

A test file with its browser can use about 1.5 GB of memory and 4 processor cores. By default, only one browser runs at a time, so that the tests work on any computer. On a bigger one, set the `TEST_BROWSERS` environment variable to go faster:

```sh
TEST_BROWSERS=3 pnpm test
```

In PowerShell: `$env:TEST_BROWSERS = 3; pnpm test`. To keep the setting, add `export TEST_BROWSERS=3` to your `~/.bashrc` or equivalent.

It is a maximum. The first browser always starts, and another one only starts when the computer has at least 1.5 GB of free memory for it, and less than 80 % of its processor in use. Otherwise, the tests wait, and tell it after 10 seconds. On macOS, only the processor is checked. This check is only done when a browser starts: a browser that already runs is not slowed down when the computer becomes busy.

To choose the value, count 1.5 GB of memory for each browser, and keep some for your other programs. It must be a whole number, 1 or more: anything else stops the tests that need a browser with an error.

The limit is for the whole computer, not for one command: tests started from another terminal or another copy of the project count too. If the tests seem stuck, they may be waiting for these to end. The wait does not count in the time limit of the tests.

Each running browser has a `markdown-editor-tests-<number>.lock` file in the temporary folder, with the number of the process that uses it. The file of a process that was killed is ignored, so there is no need to delete it.

With 4 processor cores or fewer, a file opens fewer pages at the same time: see `options` in `in-editor.js`.

## Waits

Do not use `page.waitForTimeout`: on a busy computer, the editor may not have finished in time. Instead, wait for:

- **a result**: `page.waitForFunction`;
- **a time**, such as the pause before a step to undo is recorded: `editor.pass(ms)`. With the functions of `withClock`, in `in-editor.js`, the clock of the page is simulated and `pass` is immediate. Use them unless the test looks at the images one by one, uses a worker, or measures the time that something takes.

## Time limits

Each test of the editor has 2 minutes, and each wait or action in its page has 1 minute: see `testTime` in `webview.js`. Do not set a `timeout` on a `describe`: it is the limit of the whole group, and Node cancels all the tests that are left when the group is slow. To check that a function is fast enough, use `cpuTime` instead of a clock. To check that something is not done twice, count it instead of comparing two durations: see `lute.js`.

## Why a test failed

When a test of the editor fails, its full name, its error and the state of its pages are added to `markdown-editor-tests-failures.log`, in the temporary folder. The test explorer of VS Code only shows "1 subtest failed" for some tests: read this file to know which one, and why.

## Failures on a busy computer

> [!WARNING]
> When the computer is overloaded or short of memory, some tests can fail although nothing is broken.

These failures look like this:

- `Timeout ... exceeded`, or `The test did not end in 120 s`
- other tests fail the next time

Before looking for a bug, close the programs that you do not need, such as other VS Code windows, and run the file that failed alone:

```sh
node --test test/load-text.test.js
```

If it passes, run everything again with less at the same time:

```sh
TEST_BROWSERS=1 node --test --test-concurrency=2 "test/*.test.js"
```

A test that still fails when its file runs alone is a real failure.
