export const fixtures = [
  {
    id: 'short',
    label: 'Short compatibility check',
    text: 'A short briefing for the final keyboard and audio playback check. This clip should last a few seconds.',
  },
  {
    id: 'near-limit',
    label: 'Near-limit briefing',
    text: 'Good morning. Here is your Downlink briefing. In Brisbane, gardeners are getting ready for the summer growing season. At the coast, volunteers have started their annual count of nesting shorebirds. And tonight, if the skies are clear, look west just after sunset for a chance to see Venus. Bring a light jacket if you plan to stay after dark.',
  },
  {
    id: 'numbers',
    label: 'Number-heavy briefing',
    text: 'At 07:45 on 12 June 2026, bus 314 ran 8 minutes late. The rainfall gauge showed 12.75 millimetres. Of 1,204 survey responses, 63.5 percent supported option 2. Call 07 5550 0123 before 17:30 and quote reference 90817264. The last word is lighthouse.',
  },
].map((fixture) => ({ ...fixture, characters: fixture.text.length }));

export const narrators = [
  { id: 'bf_isabella', label: 'Isabella · British English' },
  { id: 'af_heart', label: 'Heart · American English' },
];
