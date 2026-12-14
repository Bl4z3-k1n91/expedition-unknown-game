export const json = (res, status, body) => res.status(status).json(body);
export const clean = (value, max = 24) => String(value || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, max);
