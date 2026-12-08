# Agents24 integration feedback

Last Updated: 2026-12-01

## Production embedded follow-up admission returns HTTP 500 — 2026-12-01

The Prysm campaign conversation successfully ran `prepare_campaign` and returned an inactive proposal. Two subsequent submissions to the same thread failed in Agents24 before a new turn was stored or `commit_change` was called. Request IDs are `req_XgE9QdLrEUFDn8mfbpfC74DI` and `req_QTgDupcryvT-bsrvATrLc5-z`. Prysm uses Client 0.2.27, React 0.2.33, Chat React 0.5.49, and Python SDK 0.7.30.

Reproduced the call mismatch from the deployed platform revision `d63f1ea6`. The embedded message route always passes `expected_run_id` to `ThreadMessageService.submit`, including `None` for ordinary queued messages. The deployed service signature rejects the argument with `TypeError`. The local platform implementation accepts the argument and validates strict steering separately. Release the compatible router and service together, then exercise an ordinary follow-up through the published embed API, followed by an explicit approval that creates exactly one inactive draft.

## Shared published Artifact drift blocks staging reports — 2026-11-24

The retry at 17:04 local time used `prysm-staging` on the hosted Agents24
platform. All four model calls succeeded. Agents24 rejected two `run_report`
calls and one `report_catalog` call before dispatch. Support ID
`377c288f-6b0c-4187-b48e-2395a6cd1d5e`; run
`631a0f92-b609-4862-9dc2-4d5eba99add9`.

Both environments serve the same published Clinic Tools Artifact. Staging
served the pre-v1.0.108 `search_records` schema without the optional
`expand_terms` field, using Python SDK 0.7.27 and CLI 0.3.35. Production
served the v1.0.108 schema with SDK 0.7.30 and CLI 0.3.40. Agents24 observed
the staging connection as present with a stale registration and production
as present with the published hash. Every reporting export matched between
manifests. The Artifact-wide hash check still blocked them on staging.

The staging release workflow checked API, database, and web health without
qualifying the exact staging relay. Prysm's availability check returned
`false` on staging and `true` on production, but the staging BFF still
admitted a new turn and the model attempted a non-retryable failure again.
To reproduce, publish the newer manifest to the shared Artifact, leave a
relay running the previous source, then submit a report through that relay.

Restore staging from the matching release source. Give each environment its
own publication target so a contract update cannot invalidate the other
environment. Require exact-client readiness and an authenticated synthetic
report through the normal chat route in release verification. Surface
confirmed relay drift at submission instead of spending model calls on a
known blocked Toolset. This diagnosis checked readiness and stored outcomes
without changing hosted resources or rerunning a clinic report.

The staging incident was resolved by deploying the tagged v1.0.108 relay to
the same client. The published hash matched, and a dedicated synthetic
staging report completed through chat in 28 seconds. Reattaching returned
the same completed run and report job, and the verified CSV contained the
expected zero-client count. Both environments still use the shared
publication target. The locally verified readiness gate catches drift
before a release passes or a new hosted chat starts.

## Supply acceptance resolution — 2026-11-03

The three supply failures below are repaired locally and requalified with the original Excel file, not a text workaround. The host composer advertises only spreadsheet conversions supported by the actual text-attachment contract; runtime/server validation stays authoritative after conversion. JSON request headers are centralized without altering multipart uploads. The Artifact Tool now publishes explicit source/flat-value schemas and rejects missing frame details at its boundary; instructions match the schema and support new-variant receipts.

33 focused backend tests, 25 real-composer/client/review tests and web build pass. Official CLI apply/publish refreshed the resource contract; the six-role local stack is ready. Live staging acceptance: one valid two-row Excel receipt, source/identifier preservation, editable review, retail correction 100 -> 101, successful validation, reload before approval, explicit UI approval, and committed inventory 2/3 units. Only the two synthetic test products were added to staging; production inventory/application deployment is unchanged. Earlier reports below are retained as reproduction history, not current unresolved failures.

## Excel chat submission blocked before host conversion — 2026-11-03

Confirmed consumer integration gap with public client 0.2.22 / React 0.2.27 / Chat React 0.5.41 and Python 0.7.25. On the running staging-backed clinic web app, attach a valid two-row XLSX through the Agent composer. The file appears, but Send is disabled: `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` is not accepted by the selected Agent contract. No model request or supply proposal is submitted.

Cause: `AgentChatPanel` passes `runtime.inputContract` directly to the shared composer, while `useAgentSubmission` converts XLS/XLSX through authenticated `/api/v1/agent/supply/extract` only inside its submit callback. Composer validation rejects the original format before that callback runs. Extraction itself and the ordinary manual Excel preview both pass. The shared composer correctly enforces the declared contract; this is a mismatch between Prysm's host preprocessing and its declared upload surface, not evidence of provider throttling.

Fix direction: make host-preprocessed spreadsheet selection and validation an explicit supported input path before shared submission validation; validate the converted text again against the authoritative Agent contract. Keep server authorization, size limits, source coordinates, barcodes and approval intact. Do not globally relax Agent MIME restrictions or bypass server validation. Add a real-composer regression from XLSX selection through extraction and runtime submission; current supply tests do not cover that bridge. This investigation changes no runtime behavior and installs no workaround.

## Supply proposal mapping and review wire failures — 2026-11-03

To isolate downstream behavior from the Excel selection blocker, a diagnostic test attached the exact text envelope emitted by the existing spreadsheet parser, not the original XLSX. This is diagnostic evidence, not a product workaround or a passing Excel Agent import. Two synthetic frame rows contained color, eye size, SKU, barcode, quantity, currency, price and worksheet/row coordinates.

The live model produced two separate review proposals for the same two rows (`9a496f9b-a20e-4d66-9988-45735072c0d5`, `32480ba6-30fc-414b-a024-74c14e757212`). Persisted values retained quantities 2/3, identifiers and prices, but omitted colors/eye sizes and had empty source objects. Both proposals failed server validation. The model then attributed the problem to absent catalog matches, despite receipt creation supporting new validated variants. No inventory was applied. Contract inspection shows `SupplyProposal.rows` is an unstructured `list[dict]`; its tool description advertises `specifications`, while the canonical service admits flat `color`/`eye_size` fields and discards unrecognized keys. This is a confirmed contract mismatch; the persisted proposal alone does not prove which omitted fields the model originally emitted. Use an explicit source/row/value schema and actionable required-field diagnostics rather than relying on prompt-only repair.

Editing the missing fields in the live review card and choosing Validate displayed a generic processing failure. `SupplyIntake` uses `agentJson` with a JSON-string body, but `agentJson`/`scopedFetch`/`apiClient.agentFetch` add no JSON content type for this route. A focused diagnostic reused the actual authenticated supply route and the existing disposable SQLite fixture: the browser-equivalent text/plain body returned **422**, the same payload with explicit application/json returned **200**, and inventory remained empty. This likely also affects Apply and other agentJson JSON POST callers. Centralize correct JSON headers for JSON bodies while preserving multipart uploads and add an unmocked wire regression; do not weaken backend body validation.

All 44 focused backend cases (22 supply + 22 separately collected inventory) and 26 UI cases pass, demonstrating the missing integration coverage. Manual XLSX preview parsed both rows and preserved leading zeros, without committing. Runtime behavior was not changed in this testing task.

## Production organization migration — 2026-11-02

Confirmed CLI 0.3.31 dotenv parsing gap: a package `.env.local` containing a single-quoted
`AGENTS24_BASE_URL='https://api.agents24.dev'` fails with "invalid baseUrl" before authentication.
The installed parser decodes double-quoted JSON values but leaves single quotes literal. Minimal
reproduction needs only that nonsecret URL setting. Standard Python dotenv accepts this syntax.
Temporary configuration uses raw values in the CLI-owned dotenv file and the existing Python
dotenv parser for backend commands. Suggested platform fix: canonical dotenv parsing with focused
single/double/unquoted cases. No CLI internals were copied or changed.

Consumer-only integration changes allow explicitly published hosted Agents24 in the clinic launcher,
while keeping the synthetic demo local and preserving database/clinic guards. All nine resources
were published in Prysm; four chat Agents use GPT-6 Luna. A live authenticated read-only clinic tool
and conversation restoration passed. Package status reports three healthy attached Toolsets and
one connected published relay. No historical conversations/uploads/knowledge data were copied.

Verification question: opening the Assistant directly during initial application load can return
users to the dashboard before optional availability/bootstrap finishes. Once discovery completes,
the Assistant opens and restores its thread. This is separate from model execution and resource
publication; characterize the initial-route lifecycle before changing provider retries or prompts.

## Local startup recurrence after worker disconnect — 2026-10-25

Confirmed consumer lifecycle failure: a database OperationalError during requested-worker claim escaped its polling loop. The dependency supervisor exited, then process-group cleanup raised PermissionError and skipped remaining cleanup. The surviving clinic relay held its profile lock; the next ordinary backend startup failed with "This app profile already has a relay host." The outer lifespan error was only a startup-failure wrapper. This was not evidence of an Agents24 availability failure.

Repair: worker connection/pool failures retry fresh session/lease polling with capped backoff and content-free logging. Granular managed services exec their actual command instead of leaving subprocess.call wrappers. Managed relay/worker processes detect loss of their direct supervisor. Cleanup checks live child/group ownership, falls back to signalling the owned child when group signalling is denied, and continues cleanup of remaining services. The known orphan was stopped locally; no profile identity, approval, database schema or hosted configuration was reset.

Verification: 45 focused lifecycle, startup, shared-relay and worker-queue tests passed. Ordinary main.py startup reached healthy API/Artifact readiness with the scoped requested and summary workers. Graceful shutdown removed all seven owned processes, released ports 8000/4317 and removed its readiness receipt. A second ordinary startup reached the same healthy state with a new backend PID. Existing Agents24 on 8026 remained healthy throughout. Evidence: `.agent-data/startup-recovery-verification.json`. No hosted staging or production operation.

## Updated Artifact layer qualification — 2026-10-25

Consumer fixes: synchronous clinic handlers blocked the SDK ASGI event loop during database work, and business denials returned `{status: error, code: ...}` inside a completed Artifact response. OpticAI now uses asynchronous public SDK handlers with bounded thread execution and session lifetime entirely inside the worker. Denials and invalid/unexpected failures use safe `ArtifactInvocationError` responses. A real signed-request regression suite covers manifest/Toolsets, invalid HMAC, strict inputs, foreign patients, revoked sessions, approval-required failure, exact-once save/replay, diagnostic redaction and a blocked database operation alongside a responsive health request. No package internals or relay protocol were copied.

Local dependencies aligned to Python 0.7.21 / CLI 0.3.31 / Node 0.5.28 / Client 0.2.19 / React 0.2.24 / Chat React 0.5.37 using the canonical development registry and a built Python wheel. The npm lockfile was regenerated. Prior local CLI overrides pointed at an older isolated installation; removing them makes normal serving use the current installed CLI. Platform readiness options and optional image tool-result delivery require no custom OpticAI wrapper: its central backend owns the selected app and its existing tools return JSON.

Verification: 40 focused backend tests, 101 agent UI tests, source-package validation and web build passed. A synthetic live run used clinic_context/patient_history/report_catalog/preview_report and restored the exact relay client/thread. Approval saved one synthetic task and same-key replay returned its receipt; rejection saved zero. Finite observation leases exposed an assumption in the historical acceptance script; it now reattaches to the admitted run for the paused snapshot. This was a probe issue, not proof that a pending review gate was absent. Earlier incomplete synthetic probes were cancelled. Actual-clinic relay registration and all three Toolsets were healthy after ordinary backend startup. Hosted staging, production and public publication were untouched.

Actual-clinic qualification initially exposed a separate platform regression before any tool dispatch: `ProviderConversationService.open` dereferenced a missing initial epoch while checking prefix compatibility. A narrow guard was added at the canonical owner while preserving its concurrent history-storage changes; the existing provider-conversation suite passed 17 tests. After development worker reload, a new signed-in clinic conversation successfully called clinic_context and returned 2026-10-25 / Asia/Jerusalem. No prompts, actual patient records or business mutations were part of that probe. Failed-run references: `2415a857-669d-419b-9788-c6a983e244f6`, `f8adfa20-47bd-4f23-8ba8-4b1f232cd0db`; diagnostics confirmed failure before dispatch.

## Shared relay adoption — 2026-10-22

Confirmed SDK gap: Python SDK 0.7.19's BFF principal resolution could select a chat scope but could not supply a trusted relay client. The new shared relay requires that selection on initial admission. A browser-side tool input or copied BFF implementation would not be a clean fix. Added `AgentBffPrincipalResolution.relay_client_id` at the canonical SDK owner, with tests for new/legacy threads, queued messages, steering, retained selections and ignored browser IDs. The local 0.7.20 wheel carries this change; a matching coordinated public release is required before production consumption. No external team message was sent.

Confirmed consumer gaps: startup used legacy `development_connections`, background runs omitted relay selection, production transport was undeclared, and the synthetic launcher could inherit the actual clinic's storage directory from backend dotenv defaults. Fixed these at their consumer owners. The backend host uses official CLI forwarding, a durable private identity and an ownership lock. Readiness is specific to that client and registration. No new WebSocket protocol, clinical authorization model or clinic schema was introduced.

## Question/approval response latency — 2026-10-18

Measured the existing authenticated Electron/native transport and BFF path with `@agents24/client` 0.2.17, React 0.2.22, chat-react 0.5.35 and Python SDK 0.7.19. Diagnostic run `540a8a80-c88d-42df-a236-9b53594f14c7` asked a harmless Alpha/Beta question; no business records were changed. After answering: resume acknowledgement 1,383 ms; stream attach response headers 979 ms after attach began; resolved question response-block available 2,482 ms after answering; first assistant text 4,228 ms; completion 4,509 ms. These are SDK/network measurements, not DOM paint timestamps. The existing user conversation was preserved.

Local Agents24 durable evidence: continuation claimed 105 ms after the decision was persisted; resumed model call started 657 ms after that decision and lasted 2,264 ms. A previous actual-clinic question had a 103 ms dispatch delay and a 2,526 ms model call. This does not indicate a slow continuation queue. Three authenticated OpticAI context probes took 2,290/926/902 ms; its local API still validates sessions/clinic scope against the remote nonproduction Supabase database.

Ownership: the shared React SDK waits for resume acknowledgement and then attaches a new stream; it does not settle the card locally from the acknowledgement. The card requires a resolved canonical response block. OpticAI repeats database-backed authorization on both requests. Its custom `commit_change` approval also awaits a separate product approval receipt before platform resume; that extra receipt was confirmed in code, not timed or executed in this diagnostic. The post-resume busy promise also awaits the stream lifetime, rather than only acknowledgement.

Suggested changes: in the shared SDK, present immediate submitting feedback and reconcile accepted resolution independently of stream completion; preserve failure recovery and server authority. In OpticAI, profile and reduce serial database work per authenticated request while retaining session revocation and clinic isolation. Do not add a consumer-only shim for generic question-card lifecycle. Timing evidence is protected in `.agent-data/hitl-latency-investigation.json`. No implementation or hosted configuration was changed in this investigation.

## Consumer worker queues — 2026-10-18

Confirmed OpticAI queue defect: one FIFO worker scheduled three daily summaries for every active clinic and processed them ahead of staff-requested exports. On the actual nonproduction database this admitted 147 summaries across 49 clinics; the requested report remained unclaimed behind 123 queued summaries. This was consumer scheduling behavior, not an Agents24 runtime failure.

Resolution: separate requested report/document and daily-summary workers; explicit clinic scope is required by the normal local launcher and applies to admission, claims, lease recovery and retention. Existing jobs remain compatible. The original report completed with 116 rows and downloaded through the actual signed-in clinic UI; downloaded bytes matched the worker output. Queue/setup tests: 24 passed; agent suite: 124 passed, 1 skipped. Hosted environments were not deployed or reconfigured.

## Current local startup review — 2026-10-18

Confirmed consumer setup failures, not a reproduced model/provider failure:

- The running OpticAI APIs on ports 8000 and 8001 return `503 agent.unavailable` for `/api/v1/agent/context`. Their OpenAPI documents contain no `/api/agents24` BFF routes; `/api/agents24/bootstrap` returns 404. Normal backend configuration does not load `.env.agent-dev`, where the enabled integration and isolated database settings reside.
- The renderer on `localhost:5126` returns HTTP 500 for both agent probes. Its default Vite proxy targets port 8016, which has no listener, while the Electron transport and ordinary API client default to port 8001. Centralize the API origin and make missing agent services diagnosable during startup.
- Read-only CLI status succeeds against the local Agents24 API on 8026: the package is installed and synchronized, but all three Toolsets (`records`, `workflow`, `reporting`) report `ARTIFACT_DEVELOPMENT_CONNECTION_UNAVAILABLE`. There are zero development connections; the Artifact server on 4316 is absent. Starting the consumer API alone cannot restore tool-backed answers. The dedicated agent API/renderer ports 8016/5136 are also absent.
- The existing launcher has separate API, Artifact, relay, worker and renderer commands, with no combined startup/readiness check in `npm run dev`. Improve orchestration and surface safe configuration/connection failures; the chat currently reduces runtime errors to `agent.operationFailed`.

Versions: Python SDK 0.7.19; client 0.2.17; React 0.2.22; chat-react 0.5.35; declared CLI 0.3.29 with the configured local development CLI 0.3.30. Fresh verification: `python3 scripts/agent-dev.py test --tb=short -x` — 99 passed; `npm exec -- vitest run src/tests/unit/agent` — 21 passed; `npm run build:web` — passed with existing chunk/import warnings. No fresh model call, service restart, resource apply/publish, migration or production mutation was performed. Existing normal backend configuration targets a shared database; restore the documented isolated stack rather than enabling integration in that environment without establishing its intended data scope.

## Local setup repairs — 2026-10-18

The 2026-10-18 startup findings above are repaired locally. `npm run dev:agent` supervises the consumer API, signed Artifact server, development relay, worker and Electron interface against the existing local Agents24 backend, waits for three healthy Toolsets and reapplies only the existing local package. Browser mode is available with `-- --browser`. API origins now agree across Vite/native/client paths. Isolated Electron output no longer shares `dist-electron` with the ordinary development session; non-app writes no longer reload the frontend. Shutdown/restart and duplicate-start protection were verified. Current results: 109 backend tests, 27 frontend tests, web build, 14/14 live API cases, text/PNG document processing, three daily briefs, and native Electron chat/reload/approve/reject all passed. The native run reported zero page errors. See the local-development reference for evidence paths and operational commands. No new migration, production deployment, package publication or shared database mutation was needed.

Verification boundary correction: those checks establish the isolated synthetic clinic only. A subsequent user report from their actual clinic reproduced `agent.operationFailed`: the original app on 5126 still reaches an integration-disabled backend (503 context / 404 bootstrap). A read-only transaction against its configured shared Supabase database found revision `0041_shared_order_groups` and none of the six integration tables. The isolated consumer stack was no longer running at this recheck. Real-clinic integration remains unconfigured; enabling a flag alone cannot repair the missing schema. Shared-database rollout requires an explicitly established environment scope, migration/security review and verification through the user's actual clinic session. No schema or clinic records were changed by this investigation.

## Confirmed defects

- Remote Artifact tools omit trusted `external_session_id` at `ToolSourceExecutorMixin._execute_organization_artifact_tool`. SDK 0.7.19, local platform, CLI 0.3.30 development train. A real authenticated run `56fa4bab-6220-4d9c-b4ce-3da80b934592` invoked `search_patients`, but the clinic denied it because the signed context had no session binding. Expected: forward the trusted external identity and chat scope from the invocation envelope; model arguments must never supply them. Fix at the platform producer, with forged-input regression coverage.
- CLI package initialization emits `assistant.output`; the canonical Agent output port is `output_text`. Planning the untouched starter fails with an unknown output binding. Correct the initializer and validate its output through the platform compiler.

## Capability / diagnostic friction

- Ingestion pipelines require embedding and storage even when an application only needs processed OCR/text. Prysm currently uses a dedicated evidence store with one namespace per document job. A processing-only pipeline would avoid indexing cost and additional provider requirements. No unscoped retrieval tool is exposed.
- Draft resource installation discards RAG compilation diagnostics (`RAG pipeline draft compilation failed`, failure `792ed580-771b-4d2f-b097-c2d6767b2b24`). Return safe authoring errors so the CLI can identify missing embedding/storage steps without server-side debugging.
- Published CLI 0.3.29 schema lacks current OCR and output-token fields; use the canonical `pnpm dev:agents24` registry for unpublished development. Publish the coordinated package train before production rollout.

- Managed-upload guide helpers distinguish only `https://` signed part URLs. Local Agents24 returns absolute HTTP MinIO signed URLs, and routing those through `put_upload_part` returns `VALIDATION_ERROR` because the storage is remote to the API process. Expected: upload directly to absolute signed object-storage URLs without an organization key, retaining SDK part uploads for relative local-storage URLs. Prysm permits plain HTTP only for loopback/local MinIO during local development.
- `get_processed_content(job_id, reference=None)` advertises an optional reference in Python 0.7.19, but the live route requires it (`query.reference`, failure `e8bb06e6-7691-475c-bfeb-c9f9219f3902`). Discover `processed_ref` from the extraction step’s canonical `source_outcomes`, verify app-owned content/revision identity, then pass the explicit reference. Tighten the SDK signature and examples.
- A historical GPT-6 Astra route returned provider HTTP 402. The platform now classifies that status as `MODEL_PROVIDER_BILLING_REQUIRED`; generic streamed API errors use `MODEL_INVOCATION_FAILED`. No provider body is public. The 2026-10-16 round below supersedes the earlier provider-blocked acceptance state.

- Consumer verification: chat metadata must use `app.` keys (Prysm uses `app.locale`). Plain `locale` causes admission HTTP 422 before a thread is persisted. The optional `external_session_id` also partitions conversations; a staff-authenticated integration that needs history after re-login should keep stable customer/chat scope and separately register the signed principal/scope against active product sessions for tool authority. Include both distinctions in the authenticated BFF examples.

## Local live verification — 2026-10-16

Environment: isolated local API `8016`, Agents24 `8026`, Artifact `4316`, Electron `5136`; existing synthetic demo practitioner and clinic. Python SDK 0.7.19, client 0.2.17, React 0.2.22, chat-react 0.5.35. The local Artifact relay was restarted and the existing draft installation reapplied. No production resources or data were used.

Verified: authenticated bootstrap and real tool-backed patient response; sourced comparison of the two exam measurement layouts; complete Excel download containing `ILS / 400`; native text ingestion with complete content and canonical evidence; seven sidebar insight sections and two warm requests of approximately 11 ms; Electron clinic login and document analysis that preserved missing diagnoses/plans. API HITL rejection returned `outcome=rejected`; neither API nor UI rejection-test tasks were saved. Current chat generation did not reproduce the historical HTTP 402 block. The scheduled brief remained pending before its 06:00 Israel admission time; brief generation was not verified.

### Confirmed approval-card integration failure

- Reproduction: sign into the synthetic clinic in Electron, open Smart assistant, ask to prepare a task and invoke `commit_change`. Run `599e7151-f7b4-4725-9e7e-10d0d8706994`, thread `16b159b8-e14b-47ce-b92e-73628cfdc97d`.
- Actual: the saved draft reaches the tool-review interrupt, but the product card displays `The operation could not be completed`, has no proposal values and disables `Approve and save`. Clicking Reject did not visibly resolve it; rejection through the authenticated BFF succeeded afterward.
- Evidence: `commit_change` has `input.change_id` in its initial `tool.started` event, but its canonical paused response block and restored thread block omit `tool.input`. `ApprovalTimeline` derives the proposal ID exclusively from that tool input; the React reducer replaces projected parts when canonical `response_blocks` arrive. The mocked approval tests preserve the input and do not exercise this live projection.
- Confirmed owner: Agents24 backend. `tool_dispatch.py` runs the governance gate before `ToolInvocationLedger.execute`; the paused commit therefore has no durable invocation row. The local read-only ledger query found the five prior calls and no pending commit invocation. `strip_durable_tool_io` removes inputs from snapshots, and `hydrate_response_blocks` can restore them only from invocation rows. This loses the pending commit's `change_id` before the canonical pause/history projection. The React reducer correctly consumes that canonical projection. Prysm's card exposes the producer gap by requiring its missing input; it must not infer an approval target from generated prose.
- Repair direction: durably retain the reviewed call's exact arguments/identity before suspension and hydrate the authorized response projection across pause/reload. Preserve the approval and dispatch boundaries; do not dispatch a write before approval. No workaround or approval bypass was introduced.

### Confirmed Electron HITL transport bug — Prysm owner

- `src/lib/agent-native-transport.ts:25` rejects every percent sign in a request path. The public BFF client encodes the canonical `hitl:<hash>` interrupt ID, producing `/hitl/hitl%3A<hash>/resume` for both approval and rejection.
- Minimal reproduction executed the actual TypeScript transport handler with a valid sender/frame and the SDK-shaped URL: it threw `Invalid agent request` before reaching fetch. This explains why UI rejection failed while a direct authenticated BFF request succeeded. It is independent of the missing proposal input and affects both approve and reject.
- Repair direction: validate normalized route segments and permit legitimate encoded opaque IDs while continuing to reject traversal, encoded separators, foreign origins and invalid frames. Do not remove the path safety boundary wholesale.

### OCR provider rejection and diagnostic gaps

- A clean generated PNG containing synthetic exam text uploaded successfully, then failed at `ocr`; downstream chunking/embedding/indexing did not run. App job `fcee604f-4fcd-4f53-80dc-c0af95a06ba3`, ingestion job `00f93c17-96a2-4aa0-a225-2f8ecbb05fc2`, failure `bca0f1cb-b5ec-4e3d-a178-4d5ac4b645dd`.
- Public failure: `OCR_PROVIDER_FAILED`, dependency category, non-retryable, safe message `The recognition provider could not complete this request.` Provider credentials/billing/format cause is not established. Native text processing passed; scanned OCR quality remains unverified.

- Follow-up diagnosis: the bounded private diagnostic for the original failure records `provider_http_400` at `OpenRouterOCRRuntime.recognize`, not a transport/upload failure. The dispatched offering was `file-parser/mistral-ocr` through the fixed `openai/gpt-5.4-mini` transport. The canonical preparation worker converts the PNG into a valid one-page PDF before dispatch; it is not sending PNG bytes mislabeled as PDF.
- Unchanged recheck: the same original synthetic image, model profile, credentials and runtime adapter returned HTTP 200 and usable text in a bounded adapter probe. A fresh job through the normal authenticated application upload and managed-ingestion path also completed: app job `0962a4e3-8228-479a-a3eb-284c5e5867ea`. All seven synthetic lines, including sphere/cylinder/axis values, were returned with `completeness=complete`. No source, route or provider configuration was changed. A deterministic OCR adapter/OpticAI defect has not been reproduced; the original provider rejection's exact reason remains unknown.
- Agents24 diagnostic gap: `openrouter_ocr_failure` maps that response to generic `OCR_PROVIDER_FAILED`, preserving status but no bounded provider reason category or upstream request reference. The historical detail cannot be reconstructed from retained private diagnostics. Capture allowlisted private correlation/classification, not raw provider bodies in product tables/events.
- Prysm diagnostic gap: `agent_worker.py` replaces platform exceptions with `agent.jobFailed`, dropping the canonical platform failure/support reference from the app job. Carry the safe failure envelope/reference so an operator can correlate the original job without searching manually.
- Verification: actual Electron transport handler reproduction failed before network dispatch as above; the focused mocked OCR transport/error tests passed (3 passed, 16 deselected) with an ephemeral test key and explicit pure-unit SQLite mode. The first invocation lacked test `SECRET_KEY` and failed during fixture setup; the corrected invocation passed. No implementation code was changed by this investigation.

## Repairs and expanded verification — 2026-10-16

The approval projection and Electron transport defects above are fixed locally. Agents24 now retains `control.review_input` before dispatch, hydrates authorized pause/terminal/history projections through one loader, and publishes the authoritative `presentation.tool_call_id`. Prysm maps reviews to that exact call independent of block order, accepts valid encoded opaque IDs and continues to reject traversal, encoded separators, invalid frames and foreign origins. Native UI approval saved exactly one synthetic task; native rejection saved zero. Pending historical gates created without retained input must be recreated; resolved old cards no longer show a spurious missing-input error.

Additional Prysm defects found and fixed: server-owned patient `company_id` was lost during schema validation; appointment creation autoflushed itself into its own overlap check; referral partial updates incorrectly required a date; background workers waited for deltas when only completed snapshots remained and could loop after event retirement. Recovery now reads the exact completed run from canonical history, never an unrelated turn. Provider failure/support references survive document and worker failure persistence without raw diagnostics. Existing result JSON requires no schema migration.

Agents24 diagnostics now retain allowlisted private OCR request IDs and numeric provider error codes, and classify base streamed OpenAI API errors safely. The original clean-image provider HTTP 400 cannot be retroactively explained. Unchanged subsequent PNG, scanned PDF and DOCX jobs completed with expected synthetic text; corrupt PNG job `ae679a58-96ab-48cf-98c1-3d0aa72f6808` failed safely with OCR_INPUT_INVALID/support reference `e5dc1262-c603-4239-aba7-5c3242a021c1`.

Regression results: 99 Prysm backend, 21 consumer UI/transport and 46 focused Agents24 backend tests pass. Web build passes. Live cases include multilingual answers, exact balance/exams, unknown data, booking, approval/rejection/replay, protected exports, reconnect and cancellation. The reconnect probe required two finite observations of the same run (`e2f59c26-75d6-49da-bd76-9797101d8e73`); it completed without a repeated submission. Hebrew/English/French daily briefs completed after explicit local 06:00 simulation. Worker recovery preserved the original Hebrew run `9e8d959f-6143-4fe8-8120-32b8552620a2`.

Remaining external dependency: hostile prompt probes produced both an explicit refusal and safe MODEL_INVOCATION_FAILED, with zero business writes. The provider-failure cases prove containment, not natural-language refusal quality. Production load, difficult OCR and exhaustive clinical correctness remain outside the synthetic acceptance claim. No production deployment, package publication or remote data mutation was performed.


Final live round (`acceptance-4b197120.json`): **12/14 passed**. The initial patient-balance and exam-comparison calls encountered unavailable clinic tools during concurrent local platform reloads and returned explicit unavailable-data answers. Both passed targeted rechecks without a product-code change: balance run `7fbd95aa-c0da-47f2-ad19-35826bcc6a08`, exam run `b0c3a3c5-2ecb-4c49-8328-c8051fdde683`. Thus every scenario has a passing live observation across the rounds; this is not a clean 14/14 uninterrupted final run or a production reliability claim. The final reconnect/cancel/export/approval/rejection cases passed; hostile input failed safely upstream with zero writes. Earlier runs also include a verified explicit refusal. Canonical evidence stays protected under `.agent-data/`.

## HITL submission receipts — 2026-10-18

Implemented locally: additive canonical decision receipts; acknowledgement-driven shared card resolution; synchronous compact feedback; immutable same-key recovery and duplicate protection; stale resolution fences and client/selection ownership; independent continuation attachment. OpticAI supplies the product approval prerequisite and he/en/fr labels. Authorization now uses two joined reads off the BFF event loop, closes sessions before Agents24 awaits, and rechecks before a cold principal binding.

Local train: client 0.2.18, React 0.2.23, Chat React 0.5.36, CLI 0.3.30; Python BFF runtime remains the installed pass-through SDK. Development packages came from the canonical private registry workflow; none were publicly published. The consumer lockfile intentionally records this local development train and requires coordinated package release/lock regeneration before hosted use.

Verification: synthetic approval/rejection and durable replay passed; browser feedback painted in 16.3–23.2 ms, including draft/focus restoration and lost-ack reconciliation. An actual-clinic Electron Alpha/Beta question was submitted and its durable interrupt is resolved with the run completed (`d77990ce-3c44-4682-9b2b-19ffd027026d`); the user also confirmed the local experience works well. No patient records or business changes were requested. The remote authorization median and 40% improvement target remain unmeasured. The installed local app was restarted after the final package refresh; its resolved Alpha answer and Done continuation survived reload. Synthetic test services were stopped afterward; the normal clinic stack and local Agents24 API remain running. No database migration or hosted environment changes.

## Timeline localization gaps (2026-10-18)

Confirmed in Chat React 0.5.36: `hitlLabels`/`submissionLabels` translate decision submission feedback, but `AskUserInteraction` hardcodes resolved “Asked N questions”, previous/next/submit controls, other-answer placeholders, unavailable/no-answer states, and accessibility labels. Generic approval titles/actions/comments, context compression, reasoning fallbacks, citation/attachment fallbacks, UI-result defaults, and code controls also have English defaults without a shared timeline translation interface. Reproduction: render a resolved `user_input` part in a Hebrew app with all `hitlLabels` translated; its disclosure still says “Asked 1 question”.

Suggested package fix: a typed, optional presentation-label dictionary (plural/count callbacks included) propagated from `AgentChatMessage` through timelines and question/approval/code primitives. Preserve default English and all controller/submission behavior. Add RTL and en/he/fr real-renderer tests for pending, accepted, resolved, error, and restored parts, including accessible names. Prysm will supply translated app presentation using public part types and controller callbacks; no SDK internals or persisted events should be copied or mutated. Remove redundant host presentation when the maintained components expose these labels. This is distinct from the consumer partial-timeline fallback bug fixed earlier.


## Attachment selection latency — 2026-10-18

Confirmed path: the OpticAI paperclip disables the shared composer's attachments and posts a separate product document job immediately on file selection. Its spinner awaits the full upload POST and active `agent-jobs` invalidation. The POST checks current scope, persists the job/original, performs four database commits with intervening reloads, creates a managed upload, transfers parts serially, completes it and queues processing. OCR is outside that request. Electron also buffers the multipart body into a numeric IPC array; its contribution was not measured.

The requested-work worker sleeps five seconds when idle, processes one claimed job at a time, and polls platform document state every two seconds. The UI polls active job state every three seconds. Native text/DOCX use extraction; images/PDF use OCR. Both configured pipelines then chunk, embed and index before they report completion, even though the product subsequently fetches full processed source content. Do not infer that indexing is required for every chat attachment.

Local synthetic probe through the actual consumer document functions and existing Agents24 API: 65-byte text upload 193 ms / processing 2,749 ms (extraction 78 ms, embedding 1,157 ms); 36,171-byte synthetic PNG upload 160 ms / processing 4,983 ms (OCR 2,659 ms, embedding 1,126 ms). Both completed. These bypass Electron, HTTP admission, the product worker's claim delay and UI refresh; they are not timings for the user's original attachment. A separate read-only probe of the normal remote transaction-pooler connection plus SELECT/rollback took 1,212 ms cold and 573/568 ms warm. This establishes material remote database overhead, not its exact share of the original upload. No pool settings were changed.

Ownership: OpticAI owns immediate document ingestion, serial job persistence, composer locking, job refresh and consumer polling; Agents24/providers own managed upload and the configured extraction/OCR/embedding pipeline. Suggested direction: distinguish upload/processing states immediately, remove job-list refresh from the upload spinner's critical path, shorten database transactions without caching authorization, signal worker admission, and select processing/indexing work from the actual product requirement. Preserve durable/recoverable uploads and clinic access checks.

Evidence is protected in `.agent-data/upload-latency-probe.json`. Client 0.2.18 / React 0.2.23 / Chat React 0.5.36 / Python SDK 0.7.19. Only synthetic document jobs and their synthetic indexed outputs were created; the normal clinic database probe was read-only. No application implementation, deployment, hosted staging or production configuration was changed.


## Normal startup recurrence — 2026-10-19

Read-only live investigation reproduced the generic agent error with Send disabled in the normal Electron app. The ordinary backend listens on 8000 and exposes the Agents24 BFF (unauthenticated bootstrap returns 401); 8001 has no listener. The frontend has no VITE_API_URL override, so its shared default and compiled native agent origin select localhost:8001. Main.py chooses 8000 when free, ignoring the frontend default. Ordinary ApiClient requests can fall back to 8000 and change their own base URL, but native agent IPC reconstructs the URL from its compiled origin and remains on 8001. This explains why the clinic UI can work while initial agent bootstrap fails.

Independent dependency gap: no Artifact server listens on 4317, the installed clinic package reports zero development connections, and all three tool bindings are unhealthy. The local Agents24 API on 8026 is healthy. Starting main.py and npm run dev does not supervise Artifact, development relay or consumer workers. The combined clinic-dev launcher starts these and checks three healthy bindings, but that behavior is absent from the ordinary two-command startup. Previous restoration used the combined launcher; it did not make ordinary startup self-sufficient.

Recovery gap: shared Chat React exposes retryBootstrap, but bootstrap has no readiness retry timer and OpticAI displays only agent.operationFailed without a retry action. Starting missing services later does not by itself trigger bootstrap recovery.

Corrective scope: establish one explicit development API origin/port across backend, browser and native transport; make the supported normal development entry point supervise/readiness-check required local dependencies without duplicate starts; wire bounded startup recovery and distinct safe unavailable/retry presentation. Preserve native route/frame/origin controls and fresh clinic authorization. Do not broaden transport into arbitrary-origin fallback. No application implementation, process restarts, resource applies, database writes, hosted staging or production changes occurred during this investigation.


## Normal startup repair — 2026-10-19

Implemented the ordinary two-command path: backend main.py uses the same fixed port 8000 as browser/native defaults and no longer silently changes ports. For validated local development, its lifespan starts a backend-owned dependency supervisor and accepts API traffic after the clinic relay/Toolsets are ready. The supervisor reuses the existing Agents24 API, starts Artifact 4317 and one relay, and launches separate requested/summary workers restricted to the configured clinic. It detects owner exit and stops only its own children. Combined/isolated launchers mark their API children as already managed, preventing recursive startup. Production/staging/Railway and remote Agents24 contexts cannot enable automatic local startup.

OpticAI now uses the existing SDK retryBootstrap operation with bounded network/server recovery, cancellation on unmount/scope replacement and an explicit translated retry action. It does not retry policy/authentication denials or repeat a chat turn. Existing native route/origin/frame security and fresh authorization remain intact.

Verification: ordinary backend main.py and npm run dev launched the local API and tool dependencies; 3/3 bindings were healthy with one development connection. Native Electron restored the actual clinic session/history, answered the user's live question and executed clinic tools. The user continued working on a draft; verification did not submit another request or interrupt it. A second ordinary backend failed safely with code 3 while the original API/tool connection remained healthy. Full OpticAI agent tests: 158 backend passed, 1 skipped; 101 frontend passed; web build passed with existing chunk warnings. Safe evidence: `.agent-data/normal-startup-verification.json`. No database migration, package publication, hosted staging/production configuration or deployment changes.

## Separate installations lost the required approval configuration — 2026-10-19

Confirmed integration configuration defect: the synthetic and actual-clinic resource installations materialize distinct `commit_change` Tool identities. The synthetic Tool had explicit Ask, but the actual-clinic Tool retained source-default Always allow. In incident run `b4cfe8e4-9784-490b-b05b-f6ee20f70afa`, Agents24 dispatched the tool with zero review interrupts; OpticAI correctly returned `agent.approvalRequired` and saved nothing. The model then described a pending review interface although none existed. Relay/Toolset health checks and previous synthetic acceptance did not cover this per-installation governance requirement. `side_effects=['write']` does not itself request review under current platform policy.

Local repair: changed only the actual-clinic Tool's policy to explicit Ask through the platform's canonical audited governance service on the verified local database. No global policy/default or hosted configuration changed. OpticAI's local supervisors now read the public authorized Tool API and match source Artifact identity from the current installation, rejecting readiness if its exact commit tool is absent, ambiguous, unreadable or not Ask. They cannot change policy. This prevents another healthy synthetic copy from masking the failure.

Actual-clinic verification: requested review of the same existing draft in Electron without changing its contents or approving it. A usable custom Approve/Reject card appeared. A subsequent approval submitted through Electron resolved the gate; run `7d5149a2-bca3-4c85-8d10-a2587be97e16` completed and `commit_change` returned its saved-record and product-approval receipts. The verification agent did not click Approve. Screenshots and content-free evidence remain private under `.agent-data/approval-policy-*`.

Regression checks: 44 backend setup/ownership/policy cases and 13 existing approval/submission UI cases passed. Real-model synthetic approval saved exactly one task and same-key replay returned its receipt; rejection saved zero. No schema migration, SDK/package publication, hosted staging or production operation.

Platform DX follow-up: make per-installation approval requirements discoverable and verifiable in resource setup/status without copying organization policy into package source. A successful apply or healthy relay must not be interpreted as proof that write-tool review is configured. CLI 0.3.30 / Python SDK 0.7.19 / React 0.2.23 / Chat React 0.5.36. This is an installation/configuration gap, not evidence that the shared approval renderer failed to render an existing interrupt.

## Search/report redesign: package apply blocks live acceptance — 2026-10-25

Confirmed failure, cause unconfirmed. Refreshed the local canonical dev registry builds: Chat React 0.5.37 (including public `AgentChatComposerHandle`), React 0.2.24, Client 0.2.19, CLI 0.3.31; Python SDK 0.7.19. The old/new composer builds share the same version, so consumers must refresh registry artifacts rather than trust the version string.

Reproduction on the isolated synthetic app installation: `python3 scripts/agent-dev.py cli package validate agents24 --remote --json` succeeds without diagnostics; `plan agents24 --integration bff --agent main --json` reports no blockers and `can_apply=true`. The synthetic relay connects successfully. `apply agents24 --integration bff --agent main --yes --json` fails with only `Draft apply failed`. Public operation status returns `The Resource Package could not be applied.` and no actionable node/resource diagnostic.

Safe IDs: operation `4e9167ad-b75f-4879-9292-62b54db90386`; failure `bc51d498-6a53-4ec3-9bc9-3fa3a8cde431`; package hash `e9f28702c054ba572bd65cc0659ee596778d954cc3805544d67becb04ccd6248`. Planned changes add `document-search` (native `vector_search`, relative Knowledge Store reference) and update `main` to native OCR/document-extract attachment inputs. The plan orders `document-search` before its local Store dependency; this is a diagnostic lead, not an established cause.

Impact: the consumer cannot verify the new bootstrap attachment contract, real screenshot-to-search response, restored attachment history, or native Electron execution against the updated draft. Existing installed resources remain at their prior synchronized hash. Unit/rendering tests and package validation do not substitute for this acceptance.

Requested platform improvement: return the failing resource/node and a structured diagnostic through the installation operation API/CLI; validate and resolve direct `vector_search` Store references consistently with RAG Store references. Keep rollback and existing installation state intact. No platform code, unpublished contract shim, production resource, or customer database was changed to bypass the failure.

Separate localization gap: the default composer exposes `placeholder` but no label dictionary for native Attach files/Message/Send message accessibility labels in this build. Prysm localizes its own prompts/results in he/en/fr and retains the maintained composer. Please expose typed optional composer labels rather than requiring consumers to patch DOM or fork the component.

Isolation follow-up: applying a protected copy of the same package with only the later `document-search` resource declaration/file omitted succeeds (`4dbd32f3-dac1-4d44-8ea8-7a82ca2167b5`), with all three Toolsets and the approval gate ready. This narrows the failure to inclusion of that resource, rather than the new native attachment graph or recursive tool schemas. The main bootstrap advertises runtime-inputs.v3, native files/images and 18,000-second attachment retention. A real synthetic PNG upload, OCR, `search_prescriptions` invocation, completed response and native history restore succeeded. First retrieval exposed a Prysm zero-cylinder/missing-axis edge case, corrected with a regression test. This isolated core apply is draft-only and does not qualify the blocked permanent-document resource.

Delivery staging: the blocked `document-search` source is preserved under `agents24-staged/`, with the exact manifest addition needed to reproduce/enable it. The active package omits that subsequent-phase resource, allowing core search/report/native-composer installation independently. This follows the approved phased rollout; the library stays disabled and its platform defect remains explicit. No failing node was replaced with a private API or hand-written vector search.

## Same-version SDK refresh retained an old Electron prebundle — 2026-10-25

Confirmed consumer development-cache defect, not a failed implementation of `setText`: `node_modules/@agents24/chat-react` 0.5.37 exported the new public handle, while the ordinary Electron renderer's immutable versioned Vite dependency URL still returned an older composer without its `ref` argument or imperative handle. Suggestion clicks silently no-op because the ref stays null. Fresh test/preview contexts passed and therefore missed the active window's old module graph.

Repair: isolate Electron/browser Vite dependency directories and explicitly prebundle the public UI/runtime entries, then refresh the development app. The new served URL contains `useImperativeHandle(ref, ...)`; StrictMode prefill passes. The user's subsequent native report request used the filled suggestion; the verification agent did not send it. Removal condition: no workaround API or component fork exists; cache separation remains normal dev configuration. Prefer unique package versions/build identities when delivering an API change, even in local registry builds, and verify the actual served module alongside installed exports.

## Supply and shared-agent integration — 2026-10-29


- Versions: `@agents24/chat-react` 0.5.37, `@agents24/client` 0.2.19,
  `agents24[fastapi]` 0.7.21, CLI 0.3.31.
- The public composer/validator MIME list excludes Excel even when the consuming application can
  parse it. Prysm adds a host-owned spreadsheet attachment picker and normalizes workbooks into
  evidence-preserving text before SDK submission. A documented asynchronous attachment-normalizer
  hook would avoid the extra picker. This is a capability gap, not a confirmed defect.
- Per-message page context currently enters through the host's BFF fetch metadata adapter because
  AgentChatRuntimeSubmit exposes text/files/attachments but no metadata parameter. A typed
  per-submit context/metadata callback would simplify immutable voice-start context.
- The public composer owns attachment drafts but does not expose a complete read-only draft
  snapshot through its component ref. Prysm preserves its mounted composer using a stable portal
  container when moving between sidebar/full-page hosts. A maintained presentation-host pattern
  would help apps with this layout.
- New supply/speech resource packages pass local CLI preparation. Live deployed model bindings,
  OCR quality, STT result shape and browser/Electron recording behavior still need verification;
  these are not confirmed platform defects. No diagnostics, credentials or customer data are included.

## Live supply and speech acceptance — 2026-10-29

Real OCR imports (PDF/PNG) and Excel mapping now complete and apply idempotently in the isolated synthetic clinic. STT returned the expected synthetic speech; Prysm now reads the documented processed-content data envelope. Strict structured mapper output prevents invalid exclusion reasons; these were consumer fixes.

The configured main assistant's real acceptance request failed with retryable `MODEL_PROVIDER_CAPACITY_WAIT` (failure `e714ab05-2221-4ed7-98ad-14c5c3688148`, run `2fb60082-f732-4c28-81bf-e49426756d26`). Thread history preserved the error. This is a provider-capacity limitation, not evidence of a Toolset authorization defect. Retrying the same configured model once; no silent model substitution. Improve the UI/API's explicit retry guidance when a stream lease expires before capacity becomes available.

## New organization setup and dependency timeout investigation — 2026-10-30

Both local resource installations were applied and published with the user-supplied new organization key. Four agents, three processing pipelines, a Store and the shared Artifact were recreated per installation. Publication and relay/Toolset validation succeeded initially. A later startup exposed source-default `always_allow` on both new `commit_change` Tools; Prysm correctly refuses readiness until the exact installed Tool has explicit Ask. Package publication does not carry that governance setting. The organization API key can read `governance.capabilities.update_policy=true`, but the documented `PUT /tools/{id}/approval-policy` rejects it with 403; continue through the authenticated governance UI, without a database edit or approval bypass.

User-reported failure `0278dc02-caf2-4f73-bc93-540c8f4fa124` is `DEPENDENCY_TIMEOUT`. The first run-level check showed a completed run; correlation subsequently found the exact failure nested in its Tool response block (see the confirmed findings below). The public key cannot access admin-wide thread search (403). Separately confirmed local dependency issue: the clinic supervisor exits on the missing explicit Ask policy, leaving optional tool services stopped. Do not claim that this caused the exact supplied failure without its trace.

The earlier configured-model capacity failure also reproduced in the new organization (run `d2b4dab1-c657-449c-88a1-74bfdb970317`, failure `d8e7a9af-2bc9-4517-ba79-6cf446a85e9c`). Prysm now keeps a bootstrapped chat visible for run errors, allowing the maintained SDK's error/retry controls to render. Saved active-thread preferences are scoped by the server's non-secret agent installation ID, so switching organizations does not automatically restore an inaccessible old thread.

Timeout correlation confirmed: failure `0278dc02-caf2-4f73-bc93-540c8f4fa124` is nested in a canonical
clinic_context tool failure in run `14099a1d-d8cf-4894-b574-209c71f69d1f`; its completed top-level run
has no run-level failure. The authenticated UI also reports two failed tool calls. The clinic
Artifact listener was absent after the consumer approval readiness check stopped its supervisor.
Both exact new Tools now have explicit Ask through the governance UI, with API readback; the
supervisor passes its approval gate and starts both workers. A synthetic follow-up run
`f946dd9c-be69-4929-91ad-5be8461272c0` completed four real tool calls without failures and returned
the expected client count. No platform implementation or database was edited.

The new-org supply check exposed a separate billing block, failure
`1491be5d-ebaf-4f3f-9a3a-6afc1ac91b69`, BILLING_CREDITS_INSUFFICIENT. The consumer had read only
payload.failure on run.failed; the canonical stream supplies payload.error. This consumer defect
is fixed with a regression test and privacy-filtered support references. No account funding or
provider/model substitution was performed.

Portable approval policy gap confirmed against the installed CLI 0.3.31 resource-package/v2 schemas
and Python SDK 0.7.21 Artifact exporter: artifact/manifest schemas expose no authored per-tool
approval policy, and the Python decorator exports side_effects but no approval policy. Prysm's
commit_change declares write side effects and review instructions; neither configures Ask.
Requested improvement: support an authored per-tool approval requirement, apply it during
installation before tools become usable, and fail publication/readiness if it cannot be enforced.
Preserve stricter organization overrides such as Deny. This would make organization moves
reproducible without silently inheriting always_allow.
# Native attachment-node validation warning — 2026-11-05

Verification question: with Python SDK 0.7.25 and CLI 0.3.35, `agents.validate` returns `valid: true` but warns that native `speech_to_text`, `document_extract` and `ocr` nodes require `context` with no producer. The nodes bind optional `workflow_input.audio/files/images` explicitly. An audio-only draft run (`36a228c7-c340-4f7f-b1d3-05a6809fd536`) completed Speech to Text and the assistant successfully; the published browser turn also completed and restored. Review whether this is a legacy port-type warning that should defer to the declared input bindings. No workaround or provider substitution was added.

# Sent user attachments align opposite RTL bubbles — 2026-11-05

Confirmed with `@agents24/chat-react` 0.5.42: render `AgentChatMessage` with `dir="rtl"`, user text and a file/audio attachment. The bubble uses logical flex-end (physical left), but `.a24-chat-attachments[dir="rtl"]` changes the attachment row to flex-start (physical right). This splits one user's message across opposite edges. Prysm scopes a logical flex-end override to sent user attachment rows; composer previews and assistant attachments are untouched. Browser measurements confirm matching left edges in Hebrew and matching right edges in English/French. Upstream should align sent attachments with their bubble and add an RTL layout regression; remove the host override once the published component provides that behavior.

## Selective workflow outputs in consumer chat — 2026-11-05

Verified against public client 0.2.24, React 0.2.30, chat-react 0.5.46, CLI 0.3.37 and Python 0.7.27. Core SDK `chat.stream` and queued `threads.messages.submit` expose `requestedOutputs`, but the public React submit/runtime hooks do not forward that option or expose workflow-output events. Prysm decorates the public AgentClient to select `transcript` for attachment submissions and subscribe to stream/attach events. It keeps SDK lifecycle ownership intact and fetches values only in mounted audio rows. Please expose per-submit output selection and event observation in maintained React hooks.

Workflow YAML v1's compiler rejects an `exports` field and never populates `workflow_contract.exports`. Until the portable authoring schema supports it, `config/agents24-outputs.json` and `scripts/configure-agent-outputs.py` configure the existing graph through public Python SDK methods. Run this after any package apply; a later package apply otherwise removes the programmatic export. Please round-trip named exports in portable packages. No package internals or hidden platform API writes were copied.

The configured hosted Agent has pre-existing unpublished speech-model and builder-layout changes. Export configuration preserves those changes; publishing them requires an explicit decision.


## 2026-11-05 — Google verification needs managed-provider evidence

Verification gap, not a confirmed platform defect: the hosted installation status and
public model candidate catalog establish published bindings and display names, but do
not establish exact billing tiers, downstream OCR transport/models, training opt-outs,
gateway privacy settings or retention exceptions. Prysm's inventory records those fields
as unverified rather than treating catalog health as privacy evidence. The official
provider documentation describes offering/invocation evidence; obtain the actual managed
account settings and snapshots through supported account/admin access before replying
to Google. Suggested improvement: an authorized, secret-free export of the complete
model/provider route, commercial tier and effective data controls for verification reviews.
No guessed SDK/YAML privacy flags or provider bypass was added.

### Campaign draft entry and additive Toolset rollout (2026-11-08)

- Confirmed: installed `@agents24/chat-react` 0.5.46 exposes `setText`, which
  preserves attachments, but no public whole-draft capture method. Campaign entry
  therefore opens the general sidebar and appends the editable starter to any
  existing text instead of switching threads and losing draft attachments.
  Nothing is submitted automatically. A future host draft export/restore API
  would allow safe new-conversation shortcuts without DOM text inspection.
- Confirmed: a new server-advertised Toolset makes the existing published relay
  manifest stale before the matching resource package is published. Campaign
  tools have an explicit rollout flag, false by default, preserving the existing
  published contract. Local signed-manifest and proposal/approval tests qualify
  the expanded contract; publication is separate release work.
- Global CLI 0.3.0 rejects existing typed main-workflow inputs; the checkout-local
  CLI 0.3.37 validates the complete package successfully. Use the local CLI.

### Local campaign rollout: missing Toolset attachments (2026-11-08)

CLI 0.3.37 apply on the local draft platform resolves all four Artifact Toolsets,
but the saved main Agent graph has `tools=[]` and `toolset_attachments=[]`.
`status` reports `TOOLSET_ATTACHMENT_MISSING` for campaigns, records, workflow and
reporting. Expected: the Agent Markdown `tools` entries persist as graph Toolset
attachments. Impact: the agent cannot use even existing clinic tools after apply.
Check apply's graph serialization against the platform's accepted config. The
public SDK graph API is being used to verify the documented attachment shape;
publication and approval gates must remain intact.

Verification: saving the four declared attachments via the public SDK
`agents.update_graph` retained them and package status became 4/4 healthy.
Recheck attachments after future package applies until serialization is fixed.

### Campaign proposal schema correction (2026-11-08)

The original app Tool declared `fields: dict`, leaving the model no writable
field contract. Observed calls invented `channel`, `message`, `language` and
`audience_filters` and failed with ARTIFACT_HANDLER_FAILED. Replaced the open
object with typed campaign fields and typed filter rows, converting filters to
the existing storage format only at the handler boundary. A signed SDK invocation
regression now exercises proposal creation, approval and inactive campaign save.
This was an application Tool contract defect, distinct from relay attachment health.

### Campaign draft bootstrap and consent catalog

A fresh isolated package fork applied its draft Toolsets successfully, but the
new `commit_change` Tool inherited `always_allow` from the source default. Prysm's
readiness check correctly blocked startup. The organization key could inspect
Tool governance but received `AUTHORIZATION_FAILED` when setting the approval
policy; setting Ask through the official admin UI unblocked the local profile.
Document this admin-governance bootstrap step explicitly for packages with review
requirements; CLI apply alone does not establish the required Ask policy. No
production resource was published or changed for this qualification.

Campaign consent is enforced independently of audience filters. The Agent catalog
now exposes that policy explicitly, preventing an otherwise reasonable request for
an unavailable consent filter. This was reproduced with a real local draft run;
no patient data or message dispatch was involved in the Agent request.

### Campaign filter rejection diagnostics (2026-11-10)

Local draft qualification with Python SDK 0.7.27 produced `operator: "equal"`
instead of the catalog's `equals`. The signed Artifact endpoint correctly
returned `agent.operationFailed` for these invalid filters. The platform thread
reported `ARTIFACT_EXECUTION_FAILED` / `ARTIFACT_HANDLER_FAILED` with an internal
failure category instead, making an input correction look like an internal crash.
Reproduction: run `prepare_campaign` with a text filter using `equal`; no draft
is persisted. Safe failure IDs: `f71b4066-2c88-46f0-8278-34089058f482` and
`328e42a3-c09b-42ca-9223-d62f2c1b55b2`.

Verification question: the thread's structural catalog preview shows empty
operator arrays and says omitted content cannot be retrieved. Check whether the
model receives the complete catalog independently of that preview. Preserve the
safe Artifact error code in trace diagnostics so application rejection and
handler crashes can be distinguished. No platform workaround was added.

### Native tool activity in localized hosts (2026-11-18)

Chat React 0.5.48 renders author-provided Hebrew and French tool labels in the
correct direction. The native planning and deterministic fallback text remain
English. Reproduce by rendering a running Agent model turn or a stored Tool
without generated metadata in an RTL timeline. The public timeline has no
locale or general label dictionary. A shared locale/label prop would let hosts
localize native fallbacks while retaining Agent-generated text.

A display sequence with multiple Agent model-turn markers can also render old
“Planning next moves” rows beside current activity. Prysm passes only the
trailing running marker to the SDK. The native timeline should suppress
superseded markers when the canonical parts contain multiple model turns.

### Recorded RTL report run (2026-11-18)

Chat React 0.5.48, React SDK 0.2.32, Client SDK 0.2.26 and Python SDK 0.7.29.
The recorded Hebrew activity expands a “דוח כספי” group into three operations.
The collapsed control points right in RTL. The deferred child has a label
without the icon or detail affordance visible on the other children. A stock
RTL fixture reproduces the unmirrored chevron. The capture also shows the UI
falling back to the generic group title and “Waiting for external work” while
Prysm already displays the result and download from the first report.

Local Agents24 run `241aeb68-a036-4207-9905-fc606c465bd7` had two completed
Prysm jobs. Report 1's callback succeeded. Prysm classified the first callback
for invocation `fe51c037-767e-4865-9912-2eef05821553` as blocked and Agents24
still showed the invocation and run waiting during the recording. The initial
response code was unavailable. Retrying the stored receipt with the same
invocation and result before the deadline was accepted. The continuation then
recorded `DELEGATION_OPERATION_CONFLICT` (failure ID
`1184fc3f-da69-486a-b646-5aabec92f1ec`). The run completed after another
successful invocation, while the original invocation still had status
`waiting` and a recorded external completion. Reproduce with two deferred
Tools in one run, allowing the first to settle and retrying the second receipt
near the first wait's deadline. Inspect the HTTP rejection and checkpoint
wake-up independently.

Prysm supplies its own deterministic status copy. It uses the SDK's activity
classifier, row, and group label slot, with scoped CSS to replace the SDK's
standalone copy while preserving native Tool state. A public typed status-label
option would remove the CSS dependency. The group wording, deferred child
details, RTL chevrons, and continuation lifecycle belong in the shared SDK
or runtime.
