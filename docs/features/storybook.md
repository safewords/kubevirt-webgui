# Storybook

Every component of the browser app, in every state it can be in, without a
server or a cluster. The same stories are the tests: each one is rendered in
Chrome, used, checked for accessibility in both themes and measured for
coverage before a commit is accepted.

- [Running it](#running-it)
- [Where things are](#where-things-are)
- [The invented cluster](#the-invented-cluster)
- [What is checked](#what-is-checked)
- [The hook](#the-hook)
- [Limits](#limits)

The guide for writing stories is in Storybook itself, first in the sidebar:
[`web/src/Guide.mdx`](../../web/src/Guide.mdx).

## Running it

```sh
cd web
npm ci
npm run storybook
```

| Command | What it does |
|---|---|
| `npm run storybook` | Storybook on `http://localhost:6006` |
| `npm run build-storybook` | a static copy in `web/storybook-static` |
| `npm run test:stories` | every story, in Chrome |
| `npm test` | the unit tests |
| `npm run coverage` | both, and fails below 100 % |

It uses the Google Chrome that is installed. Do not run `playwright install`.

## Where things are

| Path | What it is |
|---|---|
| `web/src/**/Thing.stories.ts` | the stories of `Thing.vue`, beside it |
| `web/src/**/thing.test.ts` | unit tests of what has no screen of its own |
| `web/src/test/gateway.ts` | the server's end of the WebSocket |
| `web/src/test/cluster.ts` | the Kubernetes API behind it, in memory |
| `web/src/test/fixtures/` | the invented objects and answers |
| `web/src/test/app.ts` | starts the app anew for each story and test |
| `web/src/test/story.ts` | shows a panel or a dialog |
| `web/.storybook/` | Storybook's setup. `kit/` is a copy and is not edited here |
| `web/vitest.config.ts` | the tests' setup. It is apart from `vite.config.ts`, so building the app needs none of it |

## The invented cluster

A component in a story uses the app's own stores and its own connection. Only
the far end is invented: `gateway.ts` speaks the
[gateway protocol](../extending/gateway-protocol.md), and `cluster.ts` lists,
watches, creates, patches and deletes objects with their versions, conflicts
and permissions. The answers have the fields the server sends. When a method
in `src/extensions/` changes its answer, change its fixture too.

A call that a story does not answer fails the story, so a new request cannot
go unnoticed.

## What is checked

| Check | By |
|---|---|
| Types | `vue-tsc` |
| A stories file beside every component | `web/src/stories.test.ts` |
| Behaviour | the stories' play functions and the unit tests |
| Accessibility, WCAG 2.2 AA, light and dark | axe, in every story |
| No sideways scrolling at 320 pixels | every story |
| No misuse warning from Vue, broken picture or request to another host | every story |
| Lines, branches, functions and statements at 100 % | `npm run coverage` |

## The hook

`npm ci` in `web/` points git at `.githooks/`. A commit that touches `web/`
then runs the types, all tests with coverage, the build, and Storybook's build
when its setup changed. A commit that touches only the server runs none of it.

The hook reads the files on disk, so it refuses a commit that leaves out a
changed or new file under `web/`. No pipeline renders the stories: do not skip
the hook.

## Limits

- The stories do not prove that KubeVirt behaves as the invented cluster does.
  The [e2e suite](../development.md#the-e2e-suite) does that, against a real one.
- "Run visual tests" in Storybook's own checklist needs an outside service and
  is left undone on purpose.
