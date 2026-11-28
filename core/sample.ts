import { type Guide, type Profile, type Source } from '../shared/schema';
import { HARNESS_VERSION } from './validation';

export const samples = [
  { id: 'llm-inference', title: 'What happens when an LLM answers?', query: 'LLM inference', description: 'Tokens, memory, and the tradeoff between speed and capacity.' },
  { id: 'entropy', title: 'What does entropy measure?', query: 'Entropy', description: 'Uncertainty, surprise, and why information uses logarithms.' },
];

const source = (id: string, title: string, url: string, authors: string, publishedAt: string, excerpt: string, access: Source['access'] = 'abstract'): Source => ({
  id, title, url, authors, publishedAt, accessedAt: '2026-11-29', kind: 'paper', access, excerpt,
  limitation: access === 'abstract' ? 'Abstract reviewed for this curated example. No benchmark was independently replicated.' : 'Selected source sections informed this curated example. This is not a systematic literature review.',
});

const inference: Omit<Guide, 'id' | 'createdAt' | 'adaptation' | 'provenance'> = {
  title: 'What happens when an LLM answers?',
  subtitle: 'Build a mental model of tokens, computation, and memory. Then reason about what makes generation faster.',
  query: 'LLM inference', researchAsOf: '2023-09-12', minutes: 18, mode: 'sample',
  objectives: [
    'Explain how a prompt becomes a sequence of generated tokens.',
    'Distinguish prompt processing, token generation, and their performance bottlenecks.',
    'Choose a plausible optimization from a measured service problem.',
  ],
  prerequisites: ['Basic probability: probabilities over alternatives add to one.', 'Computer memory holds data that processors must read.'],
  sections: [
    {
      id: 'mechanism', title: 'A prediction becomes the next piece of context', purpose: 'Explain the autoregressive mechanism before introducing performance terminology.', minutes: 4,
      blocks: [
        { type: 'paragraph', text: 'Consider a common decoder-only language model. You send a prompt, such as “The capital of France is”. A tokenizer turns that text into numbered pieces called tokens. A token can be a word, part of a word, or punctuation. The model assigns probabilities to possible next tokens. A decoding rule selects one, appends it to the context, and repeats. Generation stops when a stopping condition applies.', sourceIds: ['transformer', 'speculative'] },
        { type: 'process', title: 'One answer, repeated predictions', question: 'How does one model prediction become an entire answer?', steps: [
          { title: 'Tokenize the prompt', text: 'Convert text into the token identifiers the model accepts.' },
          { title: 'Process the context', text: 'Use the model’s learned parameters and attention operations to compute next-token scores.' },
          { title: 'Select one token', text: 'Convert scores into probabilities and apply the configured selection rule.' },
          { title: 'Append and repeat', text: 'The selected token becomes part of the context for the next prediction.' },
        ], takeaway: 'An answer emerges through a sequence of conditional predictions. Later predictions depend on earlier selections.' },
        { type: 'callout', title: 'Prediction is not a truth guarantee', text: 'A probable continuation can be factually wrong. Explaining the generation mechanism does not establish how well the model reasons or whether its answer is correct.', tone: 'caution' },
      ],
    },
    {
      id: 'two-phases', title: 'The prompt and the answer create different work', purpose: 'Distinguish the two phases and connect each phase to a measurable user experience.', minutes: 4,
      blocks: [
        { type: 'paragraph', text: 'Prompt processing is often called prefill. The model can process many known prompt positions together, while a causal mask prevents a position from using future tokens. During decoding, the next generated token remains unknown until the previous selection finishes. Each request therefore has a sequential component, even though the device performs many arithmetic operations in parallel.', sourceIds: ['transformer', 'speculative'] },
        { type: 'comparison', title: 'Two phases, two questions', question: 'Which part of the request feels slow?', columns: ['Phase', 'What is known?', 'Useful measurement'], rows: [
          ['Prefill', 'The entire prompt is available.', 'Time to the first generated token, including queueing and other overhead.'],
          ['Decode', 'Earlier output tokens are available. Later ones are not.', 'Time between generated tokens and total completion time.'],
        ], takeaway: 'Measure the slow phase before choosing an optimization. A faster first token does not guarantee faster completion.' },
        { type: 'callout', title: 'A concrete request', text: 'Imagine a 2,000-token prompt and a 200-token answer. Prefill processes the known prompt. Decode then extends the answer repeatedly. Those token counts describe different workloads. Treating them as 2,200 identical operations hides the distinction.', tone: 'example' },
        { type: 'check', question: 'You keep the prompt unchanged but request a much longer answer. Which part of the work necessarily grows?', answer: 'The number of sequential decoding steps grows.', explanation: 'More generated tokens require more selections and model steps. Queueing and implementation details can still affect measured latency.' },
      ],
    },
    {
      id: 'memory', title: 'Remembering earlier work changes the bottleneck', purpose: 'Explain caching without treating it as a cache of answers.', minutes: 4,
      blocks: [
        { type: 'paragraph', text: 'Attention lets a token use representations from earlier positions. For ordinary causal decoding, the system can retain intermediate attention data for those positions. This is the key-value cache, usually shortened to KV cache. It stores model computations associated with tokens. It does not store a catalogue of ready-made answers. The cache reduces repeated work, but longer contexts and more simultaneous requests occupy more memory.', sourceIds: ['paged'] },
        { type: 'paragraph', text: 'A processor needs both calculations and data movement. A workload can wait on moving data even when its arithmetic units could do more work. FlashAttention reorganizes attention computation to reduce transfers between memory levels. PagedAttention addresses a different problem: organizing the growing KV caches of concurrent requests with less wasted storage. Both concern memory, but they act at different levels.', sourceIds: ['flash', 'paged'] },
        { type: 'deep_dive', title: 'Why twice the memory does not mean twice the speed', text: 'Capacity answers how much data fits. Bandwidth answers how quickly data can move. A larger memory may allow more concurrent requests without accelerating any particular transfer. More concurrency can raise aggregate throughput while adding waiting time. A performance claim needs a workload, hardware configuration, and latency constraint.', sourceIds: ['paged', 'flash'] },
        { type: 'callout', title: 'An analogy, with a boundary', text: 'The KV cache resembles keeping useful notes while reading a document. You avoid recreating earlier work. The analogy stops there: the cache contains numerical tensors, rather than human summaries, and its contents depend on the architecture.', tone: 'insight' },
      ],
    },
    {
      id: 'research', title: 'Three research ideas attack different costs', purpose: 'Connect historical research to its mechanism without implying a current exhaustive survey.', minutes: 3,
      blocks: [
        { type: 'callout', title: 'Historical research snapshot', text: 'This curated sample covers selected work available by September 2023. It does not report the latest research. Live guides run fresh searches and display their evidence limitations.', tone: 'caution' },
        { type: 'comparison', title: 'Match the intervention to its target', question: 'What cost does each idea try to reduce?', columns: ['Idea', 'Target', 'Important boundary'], rows: [
          ['FlashAttention', 'Transfers between GPU memory levels during attention.', 'Exact attention does not make all sequence-length costs disappear.'],
          ['PagedAttention', 'Wasted storage and duplication when managing KV caches.', 'Serving results depend on concurrency, sequence lengths, and the comparison system.'],
          ['Speculative decoding', 'Expensive sequential model calls per accepted token.', 'Benefits depend on proposal cost and how often the target accepts proposals.'],
        ], takeaway: 'These methods address different costs. A strong result for one workload does not establish a universal speedup.' },
        { type: 'paragraph', text: 'Speculative decoding uses a cheaper proposal process and verifies candidate tokens with the target model. The original method includes a correction procedure designed to preserve the target sampling distribution. This is stronger than simply accepting a draft whenever it looks plausible. Its experiments establish results for their tested models and systems, rather than every language model service.', sourceIds: ['speculative'] },
        { type: 'paragraph', text: 'Read these papers as three questions: can we move less data, waste less storage, or obtain more accepted output per expensive verification? Their answers help organize the field. Their numerical benchmarks require the experimental details before you apply them to another system.', sourceIds: ['flash', 'paged', 'speculative'] },
      ],
    },
    {
      id: 'apply', title: 'Make a prediction before choosing a fix', purpose: 'Apply the mechanism to a new service problem.', minutes: 3,
      blocks: [
        { type: 'check', question: 'A service works well for one person. Under load, memory fills and requests wait, although each active request generates at a similar rate. What would you investigate first?', answer: 'Inspect queueing, concurrency, and KV-cache capacity and allocation.', explanation: 'The symptom points toward serving capacity. Measure memory use against context length and concurrency. Compare policies under the same latency target before choosing a cache-management or scheduling change.' },
        { type: 'list', items: [
          'The model generates an answer through conditional next-token predictions.',
          'Prefill processes known input. Decode extends output sequentially.',
          'The KV cache trades memory capacity for less repeated computation.',
          'Measure latency, throughput, and memory separately before selecting an optimization.',
        ] },
      ],
    },
  ],
  sources: [
    source('transformer', 'Attention Is All You Need', 'https://arxiv.org/abs/1706.03762', 'Ashish Vaswani et al.', '2017-06-12', 'Introduces the Transformer architecture, including attention and masked decoder self-attention.', 'full_text'),
    source('flash', 'FlashAttention: Fast and Memory-Efficient Exact Attention with IO-Awareness', 'https://arxiv.org/abs/2205.14135', 'Tri Dao et al.', '2022-05-27', 'Reorganizes exact attention with tiling to reduce memory transfers. Reported gains depend on tested workloads.'),
    source('paged', 'Efficient Memory Management for Large Language Model Serving with PagedAttention', 'https://arxiv.org/abs/2309.06180', 'Woosuk Kwon et al.', '2023-09-12', 'Studies KV-cache allocation and sharing in vLLM. The evaluations compare particular serving systems.'),
    source('speculative', 'Fast Inference from Transformers via Speculative Decoding', 'https://arxiv.org/abs/2211.17192', 'Yaniv Leviathan, Matan Kalman, Yossi Matias', '2022-11-30', 'Uses a cheaper proposal model and corrected verification to preserve the target sampling distribution.'),
  ],
  nextSteps: [
    'Explain the request lifecycle without using the terms prefill, decode, or KV cache. Then add the terms back.',
    'Measure first-token latency, inter-token latency, and memory under two prompt lengths and two concurrency levels.',
    'Read one original paper and identify the workload assumption most likely to differ from your application.',
  ],
};

const entropy: Omit<Guide, 'id' | 'createdAt' | 'adaptation' | 'provenance'> = {
  title: 'What does entropy measure?',
  subtitle: 'Start with a guessing problem. Derive surprise, average it, and discover the connection to compression.',
  query: 'Entropy', researchAsOf: '2022-12-26', minutes: 16, mode: 'sample',
  objectives: ['Calculate entropy for a small discrete distribution.', 'Explain why uncertainty and surprise differ.', 'Connect entropy to compression while recognizing the assumptions.'],
  prerequisites: ['A probability describes how likely an outcome is.', 'An average weights each value by how frequently it occurs.', 'log₂(8) = 3 means that 2 multiplied by itself three times equals 8.'],
  sections: [
    {
      id: 'question', title: 'How much must a message tell you?', purpose: 'Define the scope and motivate information entropy through a concrete uncertainty problem.', minutes: 3,
      blocks: [
        { type: 'paragraph', text: 'A machine emits one of four labels: A, B, C, or D. Before seeing its next label, you want to measure your uncertainty. Counting the possibilities helps when they are equally likely. But suppose A appears half the time. Guessing A now works more often. A useful measure should reflect those probabilities, rather than count four labels in both cases.', sourceIds: ['shannon'] },
        { type: 'callout', title: 'Which entropy?', text: 'This guide explains Shannon entropy for discrete outcomes. Thermodynamic entropy has related mathematics but requires physical assumptions. The word “disorder” alone does not explain either measure.', tone: 'insight' },
        { type: 'process', title: 'From a question to a number', question: 'What information do you need before calculating entropy?', steps: [
          { title: 'Define the outcome', text: 'Specify what you will observe, such as the next label.' },
          { title: 'Specify probabilities', text: 'Assign a probability to each possible label. The probabilities sum to one.' },
          { title: 'Measure each surprise', text: 'Use a logarithm to assign greater surprise to rarer outcomes.' },
          { title: 'Average the surprises', text: 'Weight every surprise by its probability to obtain entropy.' },
        ], takeaway: 'Entropy belongs to a probability distribution over a specified observation. State that observation before reporting a number.' },
      ],
    },
    {
      id: 'surprise', title: 'One outcome has surprise. A distribution has entropy.', purpose: 'Introduce logarithms through independent events, then distinguish the quantity from its expectation.', minutes: 4,
      blocks: [
        { type: 'paragraph', text: 'Define an outcome’s information content, or surprise, as I(x) = −log₂ p(x). An outcome with probability 1/2 carries one bit. Probability 1/4 gives two bits. A certain outcome gives zero bits: observing it resolves no uncertainty. “Surprise” here is a mathematical quantity, rather than an emotional reaction.', sourceIds: ['shannon'] },
        { type: 'callout', title: 'Why use a logarithm?', text: 'Two independent fair coin outcomes together have probability 1/4. Their information should add: one bit plus one bit gives two bits. Independence multiplies probabilities. Logarithms turn that multiplication into addition. The negative sign makes information nonnegative for probabilities between zero and one.', tone: 'example' },
        { type: 'paragraph', text: 'Entropy is the average information content: H(X) = Σ p(x) I(x). The symbol Σ tells you to add one term for every possible outcome. For an impossible outcome, the contribution is defined as zero. A particular rare result can carry much more information than the distribution’s average.', sourceIds: ['shannon'] },
        { type: 'check', question: 'A machine emits A with probability 0.99. It emits B with probability 0.01. Does B have high surprise, high entropy, or both?', answer: 'B has high surprise. The distribution has low entropy compared with a fair binary outcome.', explanation: 'Surprise describes the particular event. Entropy averages across both events. The low-surprise A occurs so often that it keeps the average small.' },
      ],
    },
    {
      id: 'example', title: 'A small calculation reveals a coding opportunity', purpose: 'Calculate entropy and test the result against an explicit decodable code.', minutes: 4,
      blocks: [
        { type: 'comparison', title: 'Work through four labels', question: 'How much information does each label contribute to the average?', columns: ['Label', 'Probability', 'Surprise', 'Weighted contribution'], rows: [
          ['A', '1/2', '1 bit', '1/2 bit'], ['B', '1/4', '2 bits', '1/2 bit'],
          ['C', '1/8', '3 bits', '3/8 bit'], ['D', '1/8', '3 bits', '3/8 bit'],
        ], takeaway: 'Add the final column: H(X) = 1.75 bits per label. Four equally likely labels would have entropy 2 bits.' },
        { type: 'paragraph', text: 'Now use codewords A→0, B→10, C→110, and D→111. No codeword begins with another complete codeword, so a receiver can identify boundaries without extra separators. The average length is (1/2 × 1) + (1/4 × 2) + (1/8 × 3) + (1/8 × 3) = 1.75 bits per label. A fixed two-bit code would use two bits every time.', sourceIds: ['huffman'] },
        { type: 'callout', title: 'No fractional physical bit is required', text: 'The average spans many labels. Individual codewords still contain whole bits. For this distribution, short codewords for frequent labels exactly achieve the entropy. Other distributions generally need block coding or other methods to approach their entropy closely.', tone: 'example' },
        { type: 'deep_dive', title: 'What the compression statement assumes', text: 'For an independent, identically distributed source with a known distribution, entropy gives the asymptotic lossless compression limit per symbol. This statement does not promise that every short file compresses to its theoretical average. Headers, code descriptions, finite lengths, and dependencies can matter. A code also needs an agreed interpretation at the receiver.', sourceIds: ['shannon', 'huffman'] },
      ],
    },
  ],
  sources: [
    source('shannon', 'A Mathematical Theory of Communication', 'https://people.math.harvard.edu/~ctm/home/text/others/shannon/entropy/entropy.pdf', 'Claude E. Shannon', '1948-07', 'Defines discrete information entropy and establishes source coding results under explicit source assumptions.', 'full_text'),
    source('huffman', 'A Method for the Construction of Minimum-Redundancy Codes', 'https://web.stanford.edu/class/ee398a/handouts/papers/Huffman%20-%20Min%20Redundancy%20Codes%20-%20IRE52.pdf', 'David A. Huffman', '1952-09', 'Constructs prefix codes that minimize expected codeword length for a specified finite symbol distribution.', 'full_text'),
    source('estimation', 'Dimension-Free Empirical Entropy Estimation', 'https://arxiv.org/abs/2105.07408v4', 'Doron Cohen, Aryeh Kontorovich, Aaron Koolyk, Geoffrey Wolfer', '2022-12-26', 'Studies finite-sample entropy estimation and shows why accuracy guarantees require distributional assumptions.'),
  ],
  nextSteps: ['Calculate entropy for a fair coin and a coin that lands heads with probability 0.9.', 'Explain why a random-looking string can have little semantic value.', 'Explore conditional entropy: how does knowing yesterday’s label change your uncertainty about today’s label?'],
};

entropy.sections.push(
  {
    id: 'boundaries', title: 'The probabilities and the observation matter', purpose: 'Identify where the introductory mental model stops applying.', minutes: 3,
    blocks: [
      { type: 'paragraph', text: 'The formula requires probabilities. Real measurements give finite samples, so their frequencies only estimate the underlying distribution. Rare or unseen outcomes create a difficult problem. Cohen and colleagues study accuracy bounds for entropy estimates and identify assumptions needed for their guarantees. Computing the formula accurately does not establish that your estimated probabilities are accurate.', sourceIds: ['estimation'] },
      { type: 'callout', title: 'A historical research example', text: 'The cited estimation paper’s version dates to December 2022. This sample uses it to illustrate a research issue. It does not claim to summarize the current research frontier.', tone: 'caution' },
      { type: 'comparison', title: 'Similar words, different questions', question: 'What does each quantity describe?', columns: ['Concept', 'Question', 'Boundary'], rows: [
        ['Surprise', 'How improbable was this particular outcome?', 'Depends on the assigned probability.'],
        ['Entropy', 'How much surprise do I expect on average?', 'Depends on the outcome definition and distribution.'],
        ['Meaning or value', 'Why does the message matter?', 'Shannon entropy alone does not answer this question.'],
      ], takeaway: 'A random sequence can have high entropy without communicating something useful to you.' },
    ],
  },
  {
    id: 'apply', title: 'Use the model on a different problem', purpose: 'Test transfer with an optional prediction and consolidate the explanation.', minutes: 2,
    blocks: [
      { type: 'check', question: 'Two sensors each report four labels. The first uses every label equally. The second reports A almost every time. Which has higher entropy, and which offers more opportunity for lossless compression?', answer: 'The first has higher entropy. The second offers more compression opportunity under the stated distributions.', explanation: 'The nearly constant sensor is more predictable, so its average surprise is smaller. A suitable code can exploit that skew. This prediction assumes comparable encoding overhead and an appropriate source model.' },
      { type: 'list', items: ['Define the observation before assigning probabilities.', 'Information content describes one outcome: −log₂ p(x).', 'Entropy averages information content across outcomes.', 'Compression exploits predictable structure. Meaning requires another account.'] },
    ],
  },
);

const aliases: Record<string, typeof inference> = {
  'llm inference': inference, 'llm-inference': inference, 'inference': inference,
  'what happens when an llm answers': inference,
  'entropy': entropy, 'what is entropy': entropy, 'what does entropy measure': entropy,
};

export function getSample(query: string, profile: Profile): Guide | null {
  const normalized = query.trim().toLowerCase().replace(/[?!.]+$/, '').replace(/\s+/g, ' ');
  const selected = aliases[normalized];
  if (!selected) return null;
  return {
    ...structuredClone(selected), id: crypto.randomUUID(), createdAt: new Date().toISOString(),
    adaptation: 'Curated sample for an analytical reader with introductory college mathematics. This fixed example does not use your profile. Live guides adapt their teaching plans to your preferences and topic-specific feedback.',
    provenance: {
      harnessVersion: HARNESS_VERSION, profileVersion: profile.version, model: 'Curated reference example', reviewed: false,
      limitations: ['Historical source selection, not a current literature review.', 'Curated example, not a live agent generation or an independently validated learning assessment.'],
    },
  };
}
