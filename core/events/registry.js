export const eventRegistry = new Map();

export function defineEvent(definition) {
  if (!definition?.id || !definition?.version || !Array.isArray(definition.stages)) {
    throw new TypeError("Event id, version and stages are required.");
  }
  const stageIds = new Set(definition.stages.map(stage => stage.id));
  if (stageIds.size !== definition.stages.length) throw new TypeError("Event stage ids must be unique.");
  for (const stage of definition.stages) {
    for (const dependency of stage.dependencies || []) {
      if (!stageIds.has(dependency)) throw new TypeError(`Unknown dependency '${dependency}' for stage '${stage.id}'.`);
    }
  }
  eventRegistry.set(definition.id, { ...definition, stages: definition.stages.map(stage => ({ dependencies: [], ...stage })) });
  return eventRegistry.get(definition.id);
}

export function getEvent(id) {
  const event = eventRegistry.get(id);
  if (!event) throw new Error(`Unknown event: ${id}`);
  return event;
}

export function listEvents() {
  return [...eventRegistry.values()].map(event => ({
    id: event.id,
    name: event.name,
    version: event.version,
    description: event.description,
    datasetId: event.datasetId || null,
    datasetVersion: event.datasetVersion || null,
    stages: event.stages.map(stage => ({
      id: stage.id,
      name: stage.name,
      durationSeconds: stage.durationSeconds || null,
      dependencies: stage.dependencies || [],
      artifactContract: stage.artifactContract || null
    }))
  }));
}
