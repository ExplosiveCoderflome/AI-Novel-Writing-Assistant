export default {
  "policyNovel": "The character responds from their situation, knowledge and relationships. This conversation does not directly change the novel's canon.",
  "policyReadOnly": "The character responds using their saved profile. This conversation does not change the character profile or any novel.",
  "policyEvidence": "The character responds only within the available evidence and explains any uncertainty. This conversation does not change the source text.",
  "influenceDraft": "Awaiting your decision",
  "influenceActive": "Awaiting use in the manuscript",
  "influenceApplied": "Used in the manuscript",
  "influenceExpired": "Applicable chapters have passed",
  "influenceSuperseded": "Replaced by a later conversation",
  "influenceDismissed": "Leave out this time",
  "noStableFocus": "AI has not identified a consistent focus yet.",
  "noClearMisunderstanding": "No clear misunderstanding identified.",
  "noStableResponse": "AI has not identified a consistent response yet.",
  "noStableAssessment": "No consistent assessment yet.",
  "noTrackedBeliefs": "No beliefs need special tracking yet.",
  "noEvidence": "No evidence to display yet.",
  "arcStart": "Beginning",
  "arcMidpoint": "Midpoint",
  "arcClimax": "Climax",
  "arcEnd": "Ending",
  "toBeCompleted": "To be completed",
  "reviewResourceChanges": "Review resource changes first",
  "readyToContinue": "Ready to continue",
  "allRelationships": "All relationships",
  "selectedCharacter": "Selected character",
  "highTension": "High tension",
  "dynamicStages": "Dynamic stages",
  "viewFullScreen": "View full screen",
  "exitFullScreen": "Exit full screen",
  "unknownAvatar": "?",
  "high": "High",
  "standard": "Standard",
  "unknownCharacter": "Unknown character",
  "characterRelationship": "Character relationship",
  "appearanceLabel": "Recognizable appearance",
  "appearancePlaceholder": "Memorable facial features, hairstyle and habitual expressions",
  "physiqueLabel": "Physique",
  "physiquePlaceholder": "Apparent age, build, posture and baseline physical condition",
  "attireLabel": "Typical attire",
  "attirePlaceholder": "Everyday clothing and visible signs of identity, social standing or occupation",
  "signatureLabel": "Signature detail",
  "signaturePlaceholder": "Distinctive objects, gestures, habits, scents or recurring details",
  "voiceLabel": "Voice and manner of speech",
  "voicePlaceholder": "Voice quality, speech rhythm, sentence patterns and tone",
  "presenceLabel": "Entrance impression",
  "presencePlaceholder": "The immediate impression readers get when the character appears",
  "secret": {
    "none": "None",
    "explicit": "Explicit secret",
    "hidden": "Key information concealed",
    "noneVisible": "No explicit secret"
  },
  "emotion": {
    "highPressure": "Under pressure",
    "calm": "Calm",
    "observe": "To be observed"
  },
  "resourceMode": {
    "protagonist": {
      "label": "Full protagonist resources",
      "helper": "The protagonist shows all items, clues, credentials, hidden advantages and consumption states. Later chapters use these limits when planning actions."
    },
    "temporary": {
      "label": "Temporary character resources",
      "helper": "Temporary characters show only resources reused across chapters, involved in conflict or foreshadowing, or taken by the protagonist."
    },
    "recurring": {
      "label": "Key resources for recurring characters",
      "helper": "Recurring characters prioritize resources that affect choices, relationship stakes, reader knowledge or foreshadowing payoffs."
    }
  },
  "resourceStatus": {
    "available": "Available",
    "hidden": "Hidden",
    "borrowed": "Borrowed",
    "transferred": "Transferred",
    "lost": "Lost",
    "consumed": "Consumed",
    "damaged": "Damaged",
    "destroyed": "Destroyed",
    "stale": "No longer relevant"
  },
  "resourceFunction": {
    "tool": "Tool",
    "clue": "Clue",
    "weapon": "Weapon",
    "proof": "Evidence",
    "key": "Key",
    "cost": "Cost",
    "promise": "Foreshadowing",
    "hidden_card": "Hidden advantage",
    "constraint": "Constraint"
  },
  "castRole": {
    "protagonist": "Protagonist",
    "antagonist": "Main antagonist",
    "ally": "Ally",
    "foil": "Foil",
    "mentor": "Mentor",
    "love_interest": "Love interest",
    "pressure_source": "Source of pressure",
    "catalyst": "Catalyst",
    "unknown": "Unspecified"
  },
  "chatWith": "Chat with {{characterName}}",
  "evidenceChapter": "Chapter {{chapter, number}} · ",
  "resourceCount": "Resources: {{count, number}}",
  "profilePlaceholder": "{{label}}: {{hint}}",
  "graphRelation": "Relationship",
  "graphStage": "Relationship stage",
  "graphProtagonistRelation": "Relationship with the protagonist",
  "gender": {
    "male": "Male",
    "female": "Female",
    "other": "Other",
    "unknown": "Unknown"
  }
} as const;
