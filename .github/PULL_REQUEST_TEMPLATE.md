<!--
Thanks for opening a PR. Please fill in every section below. Write `n/a` if a
section truly does not apply, with a one-line reason.

Do not disclose security vulnerabilities or proposed vulnerability fixes in a
public PR. Follow SECURITY.md first.
-->

## Summary

<!--
Two or three sentences, or up to three bullets, describing what changed at a
behavioural level. Frame it from a provider, package, or developer-facing
perspective rather than a file-by-file diff.
-->

## Why

<!--
The motivation. Link related issues with `Closes #NN` or `Related: #NN` when
applicable.
-->

## Test plan

<!--
A checklist of what you actually verified. Include automated commands and any
manual verification (e.g. a real publish against a provider sandbox). Be
explicit about anything important that remains untested.
-->

- [ ] `bun run check`
- [ ] `cd packages/sotsial && bun x tsc --noEmit`
- [ ] `cd packages/sotsial && bun test`
- [ ] `cd packages/sotsial && bun run bundle`
- [ ] manual verification or n/a

## Notes

<!--
Optional. Compatibility concerns, follow-ups, provider API quirks discovered,
or anything else a reviewer should know.
-->
