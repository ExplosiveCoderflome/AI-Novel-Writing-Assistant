export interface EnglishGenreSeedNode {
  id: string;
  name: string;
  description: string;
  template: string;
  children?: EnglishGenreSeedNode[];
}

export const BUILT_IN_ENGLISH_GENRE_SEEDS: EnglishGenreSeedNode[] = [
  {
    id: "genre_en_fantasy_root",
    name: "Fantasy",
    description: "Speculative worlds driven by magic systems, myth, quests, and high-stakes conflict.",
    template: "Ground magic rules, world history, and personal stakes in concrete scenes.",
    children: [
      {
        id: "genre_en_fantasy_epic",
        name: "Epic Fantasy",
        description: "Multi-layered kingdoms, ancient threats, political intrigue, and sweeping journeys.",
        template: "Balance large-scale world stakes with intimate POV character choices.",
      },
      {
        id: "genre_en_fantasy_urban",
        name: "Urban Fantasy",
        description: "Hidden supernatural societies operating beneath a modern city surface.",
        template: "Contrast grounded contemporary settings with sharp supernatural rules and investigative momentum.",
      },
      {
        id: "genre_en_fantasy_progression",
        name: "Progression Fantasy & LitRPG",
        description: "Clear skill advancement, training arcs, and measurable power milestones.",
        template: "Keep progression earned through cost, tactical problem-solving, and clear milestone payoffs.",
      },
      {
        id: "genre_en_fantasy_dark",
        name: "Dark Fantasy",
        description: "Morally grey choices, oppressive atmosphere, and steep magical costs.",
        template: "Emphasize atmosphere, dread, and irreversible consequences over easy victories.",
      },
    ],
  },
  {
    id: "genre_en_scifi_root",
    name: "Science Fiction",
    description: "Future technology, space exploration, social disruption, and human survival under change.",
    template: "Treat speculative technology as a lived constraint that reshapes character choices.",
    children: [
      {
        id: "genre_en_scifi_space_opera",
        name: "Space Opera",
        description: "Interstellar empires, starship crews, diplomacy, and galactic-scale adventure.",
        template: "Anchor big cosmic stakes in tight crew dynamics and tactical shipboard scenes.",
      },
      {
        id: "genre_en_scifi_cyberpunk",
        name: "Cyberpunk",
        description: "High-tech urban decay, corporate power, augmentation, and street-level survival.",
        template: "Highlight sensory grit, asymmetric power, and personal cost in every deal.",
      },
      {
        id: "genre_en_scifi_near_future",
        name: "Near-Future Sci-Fi",
        description: "Plausible emerging technologies colliding with everyday institutions and ethics.",
        template: "Keep worldbuilding restrained and focus on believable human fallout.",
      },
      {
        id: "genre_en_scifi_post_apocalyptic",
        name: "Post-Apocalyptic Survival",
        description: "Scarcity, fragile communities, and hard moral tradeoffs after societal collapse.",
        template: "Drive tension through concrete resource pressure, trust, and territorial risk.",
      },
    ],
  },
  {
    id: "genre_en_mystery_root",
    name: "Mystery & Thriller",
    description: "Puzzles, escalating danger, hidden motives, and tight information control.",
    template: "Plant fair clues early, tighten the clock, and make every reveal raise the stakes.",
    children: [
      {
        id: "genre_en_mystery_detective",
        name: "Detective & Crime Mystery",
        description: "Structured investigation, witness interviews, red herrings, and logical deduction.",
        template: "Build each chapter around a new lead, contradiction, or suspect pressure point.",
      },
      {
        id: "genre_en_mystery_psychological",
        name: "Psychological Thriller",
        description: "Unreliable perspectives, intimate paranoia, and mounting emotional pressure.",
        template: "Sustain doubt through subtext, domestic tension, and shifting character alliances.",
      },
      {
        id: "genre_en_mystery_cozy",
        name: "Cozy Mystery",
        description: "Amateur sleuths, close-knit communities, clever puzzles, and warm wit.",
        template: "Blend light-hearted community charm with a tightly plotted central whodunit.",
      },
    ],
  },
  {
    id: "genre_en_romance_root",
    name: "Romance",
    description: "Central relationship arcs powered by chemistry, vulnerability, and earned emotional payoff.",
    template: "Keep emotional beats specific, reciprocal, and tied to concrete character wounds.",
    children: [
      {
        id: "genre_en_romance_contemporary",
        name: "Contemporary Romance",
        description: "Modern relationships shaped by ambition, timing, family, and emotional honesty.",
        template: "Build banter, realistic friction, and unmistakable turning points in trust.",
      },
      {
        id: "genre_en_romance_romantasy",
        name: "Romantasy",
        description: "High-stakes fantasy worlds interwoven with a central slow-burn love story.",
        template: "Let political or magical danger directly test and deepen the romantic bond.",
      },
      {
        id: "genre_en_romance_historical",
        name: "Historical Romance",
        description: "Period manners, social barriers, and secret longing in richly drawn eras.",
        template: "Use period constraints and unspoken etiquette to heighten every private exchange.",
      },
    ],
  },
  {
    id: "genre_en_contemporary_root",
    name: "Literary & Contemporary",
    description: "Character-driven stories grounded in identity, family, ambition, and everyday turning points.",
    template: "Prioritize subtext, interior truthfulness, and sharp observational detail.",
    children: [
      {
        id: "genre_en_contemporary_coming_of_age",
        name: "Coming of Age",
        description: "Formative choices, shifting loyalties, and the threshold between youth and adulthood.",
        template: "Trace quiet inner shifts through ordinary milestones and honest friction.",
      },
      {
        id: "genre_en_contemporary_slice_of_life",
        name: "Slice of Life & Cozy Fiction",
        description: "Low-stakes warmth, craft, found community, and restorative daily rhythms.",
        template: "Let small sensory routines, gentle humor, and kindness carry chapter momentum.",
      },
    ],
  },
];
