# Adapt teaching from passage comments

The teacher uses feedback to revise a primer and adapt future explanations.
The intended outcome is fewer requested edits while preserving correctness and understanding.
The project has not yet measured that outcome in a human comparison study.

## Use passage comments

1. Open a primer in the web client.
2. Highlight text, a heading, or diagram labels in the primer.
3. Add your comment in the review panel.
4. Choose a question, change request, praise, or preservation instruction.
5. Describe the change or explanation you need.
6. Choose whether the teacher should remember this feedback.
7. Save the comment.
8. Select up to twelve comments.
9. Select Apply selected comments.

Comment storage makes no model calls.
Revisions require your connected OpenAI or OpenRouter API, a compatible model, and available quota.
The teacher screens the entire revision instruction and every selected comment before preference inference, planning, or research.
The teacher accepts technical and scientific learning requests and asks for clarification when the topic remains unclear.
The teacher rejects unrelated tasks, harmful action requests, and attempts to override operating rules.
Screening can make mistakes.
Your provider bills your API account for screening and subsequent agent calls.
The teacher uses your model connection without requiring an access code or the host's API key.
The teacher creates a new primer and keeps the original.
The review panel opens automatically after a selection.
Selections can span headings, paragraphs, objectives, and other teaching content.
The reader can also comment on the whole primer.
The reader can return to a saved comment’s highlighted source.
The mobile review panel preserves the reader’s position.
The reviewer checks selected comments against the revised primer.
Questions and change requests guide revisions.
Praise and preservation identify explanations the revision should retain.
Deleting a comment does not remove an existing teaching preference.

## Connect your model API

1. Open the model connection controls in the web client.
2. Select OpenAI or OpenRouter and enter a compatible model ID.
3. Enter your provider API key.
4. Connect and allow one small provider call to check access and tool calling.
5. Generate a technical or scientific primer, or revise an existing primer.
6. Disconnect when you finish using the connection.

Sample primers require no account or API key.
The provider can charge for connection checks, screening, generation, and revisions.
The web app sends your key through the backend over HTTPS.
The backend encrypts the key and expires the connection after 24 hours.
The browser never saves your key in browser storage.
The application operator can access decrypted credentials during runtime.
Disconnecting removes the encrypted key and cancels unfinished primers.
The provider can still bill requests already in progress.
The app rejects arbitrary provider base URLs.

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

## Manage your library

The library belongs to an anonymous browser profile.
The server checks ownership before listing, opening, revising, or deleting primers.
Other browser profiles cannot access your saved primers through the API.
Anyone using your browser profile can open its library.
The server operator can access stored primers through backend administration.
The app uses a 30-day browser cookie instead of account sign-in.
Another device or private browsing window gets a separate profile.
Clearing cookies or session expiry removes access without deleting saved data.
The app cannot recover a profile after you lose its cookie.

1. Open the saved primer or find its library entry.
2. Select **Delete primer**.
3. Read the confirmation and confirm deletion.

Deletion removes the primer, its passage comments, and its feedback records from active storage.
Deletion also removes that primer’s saved generation artifacts.
The app keeps saved revisions and remembered teaching preferences.
Saved revisions can contain passages or comments from the original.
Separate revision histories can retain earlier passages or comments.
Remove remembered preferences separately through your learning profile.
The app blocks deletion while a revision of that primer runs.
Wait for the revision to finish before deleting the original.
Deletion does not erase exported PDFs, saved revisions, or database backups.
Cloudflare can retain completed Workflow history after deletion.
The app does not promise immediate erasure of every historical copy.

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
