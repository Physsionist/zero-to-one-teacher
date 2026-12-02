# Evaluate teaching quality

Passing software checks establishes API and rendering behavior.
Passing model review does not establish factual correctness or learning.

## Current checks

- Unit checks cover source parsing, personalization, lesson validation, and actual DeepAgents tool loops.
- API checks cover saved guides, ownership, feedback concurrency, profile reset, and access limits.
- Browser checks cover the reader, diagrams, tables, feedback, and mobile layout.
- Math checks compile inline and display equations using the web reader's compiler.
- Math checks reject malformed equations, unsafe commands, excessive expansion, and omitted requested equations.
- Refinement checks verify previous-guide ownership and requested-change context.
- Browser checks verify equation fonts, MathML, mobile layout, and invalid saved-equation warnings.
- CI runs API and browser checks without model calls.
- `npm run test:live:math` checks a LaTeX refinement through the configured live backend.
- The live math check uses model credits and saves private artifacts under `.cache`.
- Native checks decode both sample guides and verify every block type.
- Live checks exercise research, writing, review, and publication through Cloudflare Workflows.

## Evaluate candidate harnesses

1. Record the model, harness version, profile, prompt, evidence, and generated guide.
2. Generate guides for the same topic set with each candidate harness.
3. Ask reviewers to assess guides without seeing the candidate names.
4. Ask learners to explain the mechanism before reading.
5. Record reading time and optional deep-dive use.
6. Ask learners to explain the mechanism and solve a new example afterward.
7. Repeat a short understanding check after several days.
8. Compare correctness, transfer, retention, reading time, and generation cost.

## Evaluate the feedback loop

1. Keep the model, evidence, and reading budget comparable across candidates.
2. Compare fixed teaching skills with feedback-adapted teaching skills.
3. Counterbalance unfamiliar topics and candidate order across learners.
4. Record requested edits and steering time across successive primers.
5. Check factual correctness and performance on a new application question.
6. Repeat the understanding check after several days.
7. Record strategy removals, incorrect inferences, and generation cost.

The intended outcome is fewer requested edits without weaker understanding or correctness.
Fewer edits alone can reflect lower expectations or unnoticed errors.
This comparison remains outstanding.

## Initial topic set

| Prompt | Critical checks |
| --- | --- |
| Why can batching improve inference throughput while increasing latency? | Distinguish capacity, arrival rate, queueing, and conditional tradeoffs. Recompute each request's waiting time. |
| Explain entropy. | Define the chosen scope. Explain probabilities, units, assumptions, and a worked example. |
| Why does the Sun rise in the east? | Examine the premise. Explain rotation, apparent motion, observer position, and exceptions. |
| Explain AI alignment. | Separate definitions, technical approaches, contested claims, and current evidence. |
| How should we evaluate an agent? | Explain task success, tool errors, cost, reliability, and evaluation limitations. |

## Release gates

- A reviewer rejects fabricated sources and unsupported material claims.
- A reviewer independently recomputes worked examples and checks units.
- A reviewer checks whether the guide explains every stated prerequisite and objective.
- A reviewer checks whether each visual teaches a useful relationship.
- A reviewer checks requested refinements against the previous guide and original instruction.
- The workflow requires the final guide to pass deterministic publication checks.
- Learners can access the complete core explanation without opening optional sections.
- The team treats clarity ratings as preferences rather than demonstrated mastery.

The initial preview has no completed human learning study.
The team must complete that study before claiming improved learning outcomes.

## Initial live finding

A generated batching example reversed request waiting times and confused capacity with observed throughput.
The smaller baseline model missed those errors during review.
The configured `gpt-5.4` reviewer identified both errors in the same draft.
This diagnostic motivated the current default model.
Further checks exposed false positives without reasoning.
Paired Responses checks used medium reasoning and separated blockers from editorial suggestions.
The reviewer rejected faulty arithmetic and accepted a correct timing example.
These diagnostics do not establish performance across topics.
