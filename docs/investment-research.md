# Investment Research (v1)

One private research record per owner and normalized stock ticker, explicit draft revision and immutable reviewed versions. Research explains the enterprise; not valuation, orders, portfolio risk or trade approval. A reviewed version may be referenced by a Decision draft, never mutating the approved Decision or previous research.

## HTTP contract
GET /api/research lists compact briefs, active/latest background jobs, and AI availability. GET ?id=UUID returns owner-scoped document, version history, latest job. GET ?id=UUID&version=N returns the immutable reviewed snapshot. Authenticated, private/no-store. POST same-origin, strict JSON, max 512 KiB:
- create {symbol,company,industry}; idempotent by owner and symbol
- save {id,revision,draft}; optimistic concurrency; reviewed versions unchanged
- review {id,revision}; creates immutable snapshot, requires at least one substantive section; gaps remain visible
- generate {id,revision}; queues all six public research chapters; does not overwrite current draft
- retry {id,jobId}; only failed/incomplete chapters, same captured cutoff
- cancel {id,jobId}; release or interrupt job
- apply {id,revision,jobId}; explicitly applies completed job as new editable draft, rejects stale job or revision
- link {id,version,copyThesis}; references an immutable reviewed version in editable Decision only; copyThesis optional, requires explicit choice. Existing approvals preserved.
401 unauthenticated, 403 cross-site, 400 invalid input, 404 foreign/missing IDs, 409 stale/conflict/running, 429 rate-limited. No trade or account write.

## Codex
Persistent Mongo job with lease, heartbeat, saved completed sections, cancellation and bounded retry. Worker runs chapters one at a time (bounded resource use). Public-only ticker/cutoff/fixed topic reaches tool-enabled seat; no owner IDs, thesis, positions, private research or custom text. Each theme calls app server's agent; live public web and approved OpenStock read-only tools only. URL strictly observed from openPage/findInPage trace and dated <= cutoff. MCP context read only public data, recorded separately; unsupported facts become gaps, not verified claims. Completed result is a proposal, not auto-applied. A newer draft revision prevents applying old results. Users can manually edit and review; source facts, inferences and gaps stay distinguishable. Research link pins source version with explicit snapshot and evidence IDs.

The existing public-only `market:read` token now also exposes `get_company_research_data` (profile, FMP statement fields and cached news). Other workflows continue to request only `get_candles` by exact Codex MCP tool allowlist. No private research or account data is exposed by this tool. Older clients may see the additional read-only tool in inventory. Reviewed Research is marked due by the user's review date, >100 day evidence age, or newer cached earnings-classified news; missing or unavailable news does not imply no new filing. Auto refresh of topic research is not enabled.

## V2 autonomous exploration (new jobs)
One tool-enabled Codex discovery agent chooses its own related public research questions, investigates competitor/customer/supplier/industry/regulator sources and alternative explanations, and can use up to four public company MCP snapshots (target plus peers). OpenStock is one source, not the exclusive dataset. The evidence pool is built **before** the six analyses: only actual opened, valid dated public sources and actual, bounded public MCP data with known reporting dates receive stable server-assigned citation IDs. Subjects and topic relevance are retained and peer data is labelled. Discovery observations are model-extracted, not independently validated as literal quotations. A fixed historical cutoff remains; no invented source dates or future evidence.
The completed discovery checkpoint is saved on the durable job, with counts of rejected URLs, dates, duplicates and verified sources. Six topic analysts use the shared evidence pool, with cross-topic context and an enum restricting citations to known evidence. They distinguish direct observations, inference and unresolved questions; a missing source cannot poison an otherwise separate supported claim. Failed synthesis retries reuse discovery and completed chapters; no automatic application or approval. Prior completed jobs are not changed. Users regenerate for a V2 result. V1 already queued/failed jobs retain legacy semantics.


When the first discovery pass has fewer than three verified webpage sources, insufficient topical coverage, or no usable MCP data, the Worker checkpoints the first pass and asks the autonomous agent to supplement only missing evidence, explicitly opening the primary sources. The merged evidence is deduplicated and assigned consistent IDs before synthesis. If both passes produce no verified evidence, the job fails with a retryable no-evidence error rather than claiming a completed research report. Web call counts distinguish search/open/find actions and late completed event representations; search snippets alone are not accepted as opened-source evidence.
