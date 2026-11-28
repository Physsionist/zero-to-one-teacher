# Architecture

The application separates teaching decisions from infrastructure.
Both clients use the same lesson schema and HTTP API.

```mermaid
flowchart TD
    Web[Web client] --> API[Worker API]
    iPhone[iPhone client] --> API
    API --> D1[D1: profiles and job metadata]
    API --> Workflow[Cloudflare Workflow]
    Workflow --> Plan[Learning plan]
    Plan --> Research[Research agent]
    Research --> Writer[Writing agent]
    Writer --> Compile[Math compilation checks]
    Compile --> Review[Review agent]
    Review -->|One repair permitted| Writer
    Review -->|Pass| Validate[Publication checks]
    Validate --> Artifacts[D1: private versioned artifacts]
    Artifacts --> API
```

## Teaching execution

1. The API validates the question and captures the current learner profile.
2. The workflow creates learning objectives, prerequisites, and an explanation sequence.
3. The research agent gathers source records through bounded research tools.
4. The writer produces structured lesson blocks using the evidence packet.
5. The reviewer checks evidence support and instructional quality.
6. The workflow permits one targeted writing repair.
7. The workflow saves a passing guide and its provenance.

DeepAgents provides the specialist harnesses.
The outer Cloudflare Workflow owns stage transitions and recovery.
The harness excludes shell access, filesystem tools, and recursive delegation.
The research tools use fixed scholarly API hosts and bounded responses.
The model receives retrieved text as untrusted evidence.

Refinements load the previous guide through the same ownership checks as normal guide access.
The planner, writer, and reviewer receive the original request and previous lesson.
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
Profile updates use optimistic concurrency checks.
Feedback submissions use idempotency keys to prevent repeated application.

## Storage and identity

- D1 stores device sessions, profiles, jobs, feedback, guides, and completed stage artifacts.
- The storage interface permits a later R2 implementation.
- The API hashes session tokens before storage.
- HttpOnly cookies identify anonymous device sessions.
- Ownership checks protect every guide and job lookup.
- The preview access code permits live generation.
- Account sign-in and profile synchronization require a later implementation.

## Local execution

The local Node.js server uses SQLite and file artifacts behind the same storage interfaces.
The local runner reopens interrupted jobs and reuses completed stage outputs.
Cloudflare runs the deployed API and durable outer workflow.
Local smoke checks do not establish deployed Workers compatibility.

## Model providers

The current adapter uses LangChain's OpenAI Responses integration with DeepAgents.
The default model is `gpt-5.4`.
The preview uses the same model for every specialist.
Planning, research, and writing use low reasoning effort.
Review uses medium reasoning effort and separates blocking issues from suggestions.
An optional base URL supports testing OpenAI-compatible services.
Providers without reasoning settings require removing both effort variables.
Providers without Responses support require setting `OPENAI_USE_RESPONSES_API=false`.
Every provider must pass tool-calling and structured-output checks before use.
Endpoint compatibility alone does not establish teaching quality.
