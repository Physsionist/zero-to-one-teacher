# Adapt teaching from passage comments

The teacher uses feedback to revise a primer and adapt future explanations.
The intended outcome is fewer requested edits while preserving correctness and understanding.
The project has not yet measured that outcome in a human comparison study.

## Use passage comments

1. Open a primer in the web client.
2. Select prose within one passage, or use that passage’s Comment button.
3. Choose a question, change request, praise, or preservation instruction.
4. Describe the change or explanation you need.
5. Choose whether the teacher should remember this feedback.
6. Save the comment.
7. Select up to twelve comments.
8. Select Update primer from comments.

Comment storage makes no model calls.
Revisions require configured live generation, an access code, and available quota.
The teacher creates a new primer and keeps the original.
The reviewer checks selected comments against the revised primer.
Questions and change requests guide revisions.
Praise and preservation identify explanations the revision should retain.
Deleting a comment does not remove an existing teaching preference.

## Understand remembered teaching strategies

The adaptation agent considers only selected comments marked for future teaching.
The agent infers strategies from a fixed set of supported teaching actions.
Examples include worked examples, explicit notation, intermediate steps, and comparisons.
The agent records supporting comments and a reason for each inference.
The compiler turns strategies into bounded teaching skills for the planner and writer.
The compiler keeps raw comments and inference reasons outside executable skill instructions.
The teacher scopes uncertain feedback to its topic.
The teacher saves strategies after the revision passes checks and publication succeeds.
Concurrent profile changes prevent that job from overwriting newer preferences.
The revised primer reports whether the teacher saved its inferred strategies.

1. Open Your learning profile.
2. Inspect How the teacher adapts.
3. Remove a teaching preference to stop using it in future primers.
4. Reset the profile to clear preferences, strategies, and feedback memories.

Resetting the profile keeps saved primers and passage comments.
Future revisions use comments you explicitly select again.
Each device currently keeps a separate anonymous profile.

## Check capability limits

The current runtime supports scholarly search, equations, process diagrams, and comparison tables.
The current runtime has no image generation tool.
A model provider’s chat tools are not automatically available through its model API.
Some providers offer image generation through a separate API or an explicitly enabled tool.
The [OpenAI image tool documentation](https://developers.openai.com/api/docs/guides/tools-image-generation) describes that distinction.
Adding such a tool requires an application integration and suitable provider access.
The teacher displays its supported capabilities and gives agents the same capability manifest.
Agents must use supported representations and explain relevant limits.
Source access can remain limited to abstracts.
Automated review can miss factual or mathematical errors.

## Export a PDF

1. Open a primer in the web client.
2. Select Export PDF.
3. Choose Save as PDF in your browser’s print dialog.
4. Save the document.

The export includes expanded explanations, diagrams, equations, and source references.
The export waits for fonts and any primer images before opening the print dialog.
The export omits navigation, comments, and feedback controls.
The native iPhone client currently lacks passage comments and this PDF export flow.

## Evaluate adaptation

The teacher treats inferred strategies as tentative preferences.
Comments do not establish mastery, a fixed learning style, or improved learning.
Clarity ratings do not measure retention or transfer.
Evaluations should compare editing effort alongside correctness, application, retention, time, and cost.
The [evaluation protocol](evaluation.md) defines the initial checks.
