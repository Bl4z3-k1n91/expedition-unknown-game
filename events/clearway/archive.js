// Stage labels for displaying stored Clearway scores from before the event registry existed.
export const legacyRoomEvent = {
  id: "clearway",
  name: "Signal Lost: Operation Clearway",
  version: "legacy",
  datasetId: null,
  stages: [
    { id: "event1", name: "Archive Reconstruction" },
    { id: "manual", name: "Manual Override" },
    { id: "features", name: "Feature Hunt" },
    { id: "quality", name: "Repair + Model Handoff" },
    { id: "forecast", name: "Forecast" }
  ]
};
