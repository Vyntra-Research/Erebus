---
name: erebus-external-intel
description: Gather current primary-source context for a security hypothesis, including expected behavior, versions, defaults, upstream ownership, fixes, advisories, and duplicate risk.
---

# External intel

Use intel when it can change whether to pursue, test, narrow, or report a candidate. Prefer primary sources: current documentation, source, tests, release notes, issues, pull requests, advisories, and vendor statements.

Establish expected behavior, affected versions, correct defaults, component ownership, public-known status, and the exact fix boundary. Compare prior work by root cause, reachable mechanism, attacker path, boundary, deployment, and fix, not by keywords or a similar impact label.

A CVE, advisory, or public patch is historical intel and precedent, never a duplicate by itself. It can strengthen the current case as a known class, precedent, or variant. Dedupe only after matching the exact root cause, reachable mechanism, security boundary, deployment, and fix; a shared component or impact label is not enough.

Search before deep investment and again when a new symbol, dependency, behavior, or version gives a sharper query. Keep sourced fact separate from inference. Old public knowledge may be stale; verify current claims when they matter.

Return only the facts that change the research decision, with direct source links and any unresolved mismatch.
