# BoolForge — agent rules

Read ARCHITECTURE.md first. `src/model/types.ts` is the contract: do not change it unless your task says so.

- Work only on the files your task names (plus new test files). Do not reformat or rewrite unrelated files.
- Do not touch `src/core/`, `src/legacy/`, `rust-csg/`, `package.json` dependencies (ask in your report if you need a package).
- If `node_modules` is missing in your working dir (git worktree), run: `ln -s /home/nathan/boolforge/node_modules node_modules`
- Before reporting done, ALL of these must pass, and paste their final lines in your report:
  `npx tsc --noEmit` · `npx vitest run` · `npm run build`
- Write vitest tests for pure logic in `tests/*.test.ts`. manifold-3d works in node: `import Module from 'manifold-3d'; const wasm = await Module(); wasm.setup();`
- Commit your work on your branch with a clear message when checks pass (`git add -A && git commit -m ...`).
- Never run `git push`, never delete files outside your task, never kill processes other than ones you started.
- Report: what you built, files changed, test/tsc/build output, anything left undone or uncertain. Be honest about failures.
