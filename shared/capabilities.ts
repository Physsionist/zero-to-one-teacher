/** Runtime tools determine capabilities, regardless of a model provider's other products. */
export interface TeachingCapabilities {
  model: string;
  liveGeneration: boolean;
  research: true;
  diagrams: true;
  equations: true;
  imageGeneration: false;
  limitations: string[];
}

export function getCapabilities(config: { apiKey?: string; accessCode?: string; model?: string }): TeachingCapabilities {
  return {
    model: config.model || 'unconfigured',
    liveGeneration: Boolean(config.apiKey && config.accessCode && config.model),
    research: true, diagrams: true, equations: true, imageGeneration: false,
    limitations: [
      'This runtime has no image generation tool, even when the model provider offers image generation.',
      'Lessons support process diagrams, comparison tables, and rendered equations. They cannot run interactive simulations.',
      'Research can use abstracts when full text is unavailable. Automated review can miss errors.',
      'Remembered teaching strategies are unassessed inferences from learner feedback. They do not establish mastery or improved learning.',
    ],
  };
}
