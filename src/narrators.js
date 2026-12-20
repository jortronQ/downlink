export const narrators = [
  { id: 'bf_isabella', label: 'Isabella · British English' },
  { id: 'af_heart', label: 'Heart · American English' },
  { id: 'am_onyx', label: 'Onyx · American English' },
  { id: 'bm_daniel', label: 'Daniel · British English' },
];

export const defaultNarrator = narrators[0];

export function findNarrator(id) {
  return narrators.find((narrator) => narrator.id === id);
}
