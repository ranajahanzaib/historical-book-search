import { create } from "zustand";
type ArchiveState = {
  view: "grid" | "table" | "chronological" | "grouped";
  setView: (view: ArchiveState["view"]) => void;
};
export const useArchiveStore = create<ArchiveState>((set) => ({
  view: "grid",
  setView: (view) => set({ view }),
}));
