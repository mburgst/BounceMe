// Vite serves the TypeScript entry directly during development. A production
// build supplies the hashed URL of a second entry in the same module graph.
export default new URL('./engine.worker.ts', import.meta.url);
