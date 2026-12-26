import type { Presentation } from "./views";
// Kept separate so an eager manifest can import the host API without a cycle.
export const discover = () =>
  Object.values(
    import.meta.glob<Presentation>("../views/*/manifest.ts", {
      eager: true,
      import: "default",
    }),
  );
