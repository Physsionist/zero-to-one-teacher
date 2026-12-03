# Architecture

The application separates teaching decisions from infrastructure.
Both clients use the same lesson schema and HTTP API.
The web client also supports passage comments and PDF export.

```mermaid
flowchart TD
    Web[Web client] --> API[Worker API]
    iPhone[iPhone client] --> API
    Web --> Connect[Connect user's OpenAI or OpenRouter API]
    Connect --> Vault[D1: encrypted 24-hour connection]
    API --> D1[D1: profiles and job metadata]
    API --> Workflow[Cloudflare Workflow]
    Workflow --> Screen[Screen complete request and selected comments]
    Vault --> Screen
    Screen -->|Technical or scientific learning| Plan[Learning plan]
    Screen -->|Unclear or rejected| Stop[Stop before teaching agents]
    Plan --> Research[Research agent]
    Research --> Writer[Writing agent]
    Writer --> Compile[Math compilation checks]
    Compile --> Review[Review agent]
    Review -->|One repair permitted| Writer
    Review -->|Pass| Validate[Publication checks]
    Validate --> Publish[Publish primer and eligible teaching skills]
    Publish --> Artifacts[D1: private versioned artifacts]
    Artifacts --> API
    API --> Read[Reader studies primer]
    Read --> Comments[Reader comments on passages]
    Comments --> Revision[Revision uses selected comments]
    Revision --> Workflow
    Comments --> Remember[Reader chooses feedback to remember]
    Remember --> Screen
    Screen -->|Allowed remembered feedback| Adapt[Adaptation agent proposes teaching strategies]
    Adapt --> Plan
    Publish --> Skills[Save learner teaching skills]
    Skills -->|Next question| Plan
```

## Teaching execution

1. The API validates the request and checks ownership, rate limits, and the user's model connection.
2. The workflow screens the complete question, revision instruction, and selected comments.
3. The workflow stops rejected or unclear requests before preference inference or teaching agents.
4. The adaptation agent considers eligible remembered feedback after screening succeeds.
5. The planner creates learning objectives, prerequisites, and an explanation sequence.
6. The research agent gathers source records through bounded research tools.
7. The writer produces structured lesson blocks using the evidence packet.
8. The reviewer checks evidence support and instructional quality.
9. The workflow permits one targeted writing repair.
10. The workflow saves a passing guide and its provenance.

The screener accepts technical and scientific learning requests.
The screener distinguishes legitimate study of sensitive subjects from requests for harmful actions.
The screener rejects unrelated tasks and attempts to change operating rules or extract private data.
The screener requests clarification for ambiguous subjects.
The screener receives complete selected comments without silently truncating later instructions.
The screener has no research or execution tools.
Provider failures or invalid screening results stop the workflow.
Screening can misclassify requests and does not establish safety or correctness.

DeepAgents provides the specialist harnesses.
The outer Cloudflare Workflow owns stage transitions and recovery.
The harness excludes shell access, filesystem tools, and recursive delegation.
The research tools use fixed scholarly API hosts and bounded responses.
The model receives retrieved text as untrusted evidence.

Refinements load the previous guide through the same ownership checks as normal guide access.
The planner, writer, and reviewer receive the original request, previous lesson, and selected passage comments.
The reviewer checks requested changes alongside evidence and instructional quality.

## Equation rendering and validation

The web reader and workflow use the same KaTeX compiler.
The compiler supports inline `\(...\)` and `$...$` equations.
The compiler supports display `\[...\]` and `$$...$$` equations.
The writer defines symbols and explains each equation in words.
The compiler rejects malformed equations, unsupported commands, and unsafe extensions.
The workflow checks generated lesson fields and preserves source excerpts as evidence.
The workflow requires compiled lesson equations when a refinement explicitly requests math rendering.
The workflow checks the final guide before publication, including restored stage outputs.

The web reader provides MathML alongside visual equations.
The web reader marks invalid equations in older saved guides without hiding their text.
Browser checks verify fonts, equation markup, and mobile layout during releases and CI.
Compilation checks do not establish mathematical correctness or verify every generated page's browser layout.
The native client currently displays equation markup as text.

## Execution limits

The runtime enforces per-stage model-call limits and timeouts.
The workflow stores completed stage artifacts in D1.
The workflow can reuse saved outputs after an interrupted stage transition.
An interruption inside an unfinished agent call can repeat that call.
This implementation does not provide internal LangGraph checkpoint recovery.

## Personalization

The shared harness selects teaching skills using the learner profile and current question.
The profile stores explicit preferences separately from topic-specific feedback observations.
Feedback observations express reported difficulties and preferences.
These observations do not establish demonstrated mastery.

Each guide records the harness version, model, and profile version.
Feedback updates future plans without rewriting saved guides.
Comments identify an immutable guide, source targets, and an exact quotation.
Source targets include titles, headings, objectives, paragraphs, and diagram fields.
Selections can span targets with exact normalized text offsets.
The API also accepts previously saved section and block anchors.
The API rejects missing, changed, or ambiguous anchors.
The job snapshots selected comments before generation.
The adaptation agent infers bounded strategies from comments marked for future teaching.
The planner and writer receive compiled teaching skills for relevant topics.
The reviewer checks every selected comment, including preservation requests.
Successful publication commits inferred strategies through an optimistic profile update.
Concurrent profile edits prevent older jobs from replacing newer preferences.
Readers can remove individual strategies or reset their profile.
The [adaptation guide](adaptation.md) describes the complete feedback loop.
Profile updates use optimistic concurrency checks.
Feedback submissions use idempotency keys to prevent repeated application.

## Storage and identity

- D1 stores device sessions, profiles, jobs, feedback, passage comments, guides, and completed stage artifacts.
- D1 separately stores encrypted model connections and their job mappings.
- The storage interface permits a later R2 implementation.
- The API hashes session tokens before storage.
- HttpOnly cookies identify anonymous device sessions.
- Ownership checks protect every guide and job lookup.
- The user's model connection permits live generation without a preview access code.
- Account sign-in and profile synchronization require a later implementation.

## Library privacy and deletion

Each browser profile receives an anonymous identity through its 30-day session cookie.
The API scopes library listings and primer access to that identity’s profile.
Another visitor cannot list, read, revise, or delete someone else’s primers through the API.
Someone using the same browser profile shares its library access.
The server operator can access stored primers through backend administration.
Session expiry and cookie removal do not delete stored primers.

The owner can delete a primer through `DELETE /api/guides/:id`.
The web client provides confirmation controls in the library and reader.
Deletion removes the primer, comments, feedback, and its saved generation artifacts from active storage.
Deletion preserves saved revisions, remembered teaching preferences, and model connections.
The API blocks deletion while a revision of the primer remains active.
Job admission checks that a revision’s parent still exists.
Deletion prevents completed Workflow callbacks from republishing the primer.
Deletion keeps minimal identifiers and clears that job’s request, profile snapshot, and comment snapshot.
Database backups and completed Workflow history can retain historical copies.
Separate revision histories can retain earlier passages and comment snapshots.
The [library guide](adaptation.md#manage-your-library) explains user controls and identity limits.

## Local execution

The local Node.js server uses SQLite and file artifacts behind the same storage interfaces.
The local server stores encrypted model credentials in `.cache/local/teaching.sqlite`.
The server creates `.cache/local/model-credential-key` unless an environment variable supplies the encryption secret.
Local mode avoids sending credentials through the hosted Teacher server.
The selected model provider still receives credentials, prompts, and lesson content.
The local runner reopens interrupted jobs and reuses completed stage outputs.
Cloudflare runs the deployed API and durable outer workflow.
Local smoke checks do not establish deployed Workers compatibility.

## Model providers and credentials

The web client connects the user's OpenAI or OpenRouter API through the backend.
The user selects the model and pays the provider's API charges.
The connection check makes one small model call to verify access and tool calling.
Request screening makes another bounded model call before teaching agents run.
Generation and revision can make multiple agent calls, including review and a permitted repair.
The app never falls back to the host's model key after connection failures.
Samples require no account, model key, or provider calls.

The adapter uses LangChain and DeepAgents with fixed provider endpoints.
OpenAI connections use the Responses API.
OpenRouter connections use Chat Completions and require support for every requested parameter.
The adapter disables response storage and requests OpenRouter routes that deny provider data collection.
Provider retention policies still apply.
The adapter omits forced reasoning settings for user-selected models.
The reviewer separates blocking issues from suggestions.
Tool compatibility does not establish teaching quality or add unavailable application tools.
The public connection API rejects arbitrary base URLs.

The browser sends the key over HTTPS and clears the field after connecting.
The browser never saves the key in browser storage or URLs.
The backend encrypts keys using AES-256-GCM and a separate 32-byte Worker secret.
Each connection uses a fresh random 96-bit nonce.
Authenticated metadata binds each encrypted key to its connection, session, profile, provider, model, and expiry.
The backend decrypts keys during provider calls, so the operator can access credentials during runtime.
The API returns connection metadata without returning the key.
Jobs, learner profiles, workflow parameters, and stage artifacts never contain raw API keys.
The connection expires after 24 hours.
Hourly cleanup deletes up to 100 expired connections and cancels their unfinished jobs.
The backend rejects expired connections before cleanup runs.
Closing the browser does not delete the model connection.
Disconnecting deletes the credential from the active database and cancels its unfinished jobs.
Encrypted historical records can remain in [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) for seven or 30 days.
The Worker encryption secret can decrypt those historical copies.
The provider can still bill requests already in progress.
Changing models requires completed jobs or an explicit disconnect.
The [deployment guide](deployment.md#credential-privacy) explains hosted retention and local credential storage.

## PDF export

The web reader opens the browser’s print dialog for Save as PDF.
The export includes expanded explanations, diagrams, equations, and source references.
The export waits for fonts and any images before opening that dialog.
The print layout hides navigation, comments, and feedback controls.
The export restores the reader’s expanded sections after printing.

## Runtime capabilities

The runtime reports tools through a shared capability manifest.
Every agent receives the same manifest.
The current runtime supports scholarly research, equations, process diagrams, and comparison tables.
The runtime does not expose image generation or interactive simulations.
A provider’s separate image API does not automatically add those tools.
The writer must use supported representations and disclose unavailable capabilities.
