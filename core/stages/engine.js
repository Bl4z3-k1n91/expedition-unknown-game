import { getEvent } from "../events/registry.js";

export function stageIsUnlocked(eventId, stageId, unlockedStages = []) {
  const event = getEvent(eventId);
  const stage = event.stages.find(item => item.id === stageId);
  if (!stage) return false;
  return (stage.dependencies || []).every(dependency => unlockedStages.includes(dependency));
}

export function initialUnlockedStages(eventId) {
  const event = getEvent(eventId);
  return event.stages.filter(stage => !(stage.dependencies?.length)).map(stage => stage.id);
}

export function validateStageTransition(eventId, currentStageId, targetStageId, unlockedStages = []) {
  const event = getEvent(eventId);
  const target = event.stages.find(stage => stage.id === targetStageId);
  if (!target) throw new Error(`Unknown stage: ${targetStageId}`);
  if (!stageIsUnlocked(eventId, targetStageId, unlockedStages)) throw new Error(`Stage is locked: ${targetStageId}`);
  if (currentStageId && currentStageId !== targetStageId) {
    const currentIndex = event.stages.findIndex(stage => stage.id === currentStageId);
    const targetIndex = event.stages.findIndex(stage => stage.id === targetStageId);
    if (targetIndex > currentIndex + 1) throw new Error("Stages must be completed in dependency order.");
  }
  return target;
}
