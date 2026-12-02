export default {
  "styles": {
    "webtoon_color": {
      "label": "Color webtoon",
      "desc": "Vivid colors and clean lines"
    },
    "bl_manga": {
      "label": "Color shōjo manga",
      "desc": "Soft colors and delicate features"
    },
    "shounen_bw": {
      "label": "Black-and-white shōnen manga",
      "desc": "Bold lines and dynamic compositions"
    },
    "ink_traditional": {
      "label": "Chinese ink wash",
      "desc": "Brushwork with light washes of color"
    },
    "chibi": {
      "label": "Chibi",
      "desc": "Rounded characters with exaggerated expressions"
    },
    "realistic": {
      "label": "Realistic",
      "desc": "Lifelike lighting and shading"
    }
  },
  "formats": {
    "webtoon": {
      "label": "Vertical webtoon",
      "desc": "Tall panels for scrolling on a phone",
      "tag": "Most popular"
    },
    "4koma": {
      "label": "Four-panel strip",
      "desc": "Four stacked panels with a setup, development, twist, and payoff",
      "tag": "Classic"
    },
    "single_page": {
      "label": "Manga page",
      "desc": "A traditional manga page with panels of different sizes",
      "tag": "Traditional"
    },
    "cinematic": {
      "label": "Cinematic storyboard",
      "desc": "Widescreen framing for sweeping action scenes",
      "tag": "Dramatic"
    },
    "chat_comic": {
      "label": "Chat comic",
      "desc": "Chat bubbles tell everyday stories suited to social feeds",
      "tag": "Lighthearted"
    },
    "chibi_comic": {
      "label": "Chibi comic",
      "desc": "Rounded, miniature characters in playful scenes",
      "tag": "Cute"
    },
    "ink_comic": {
      "label": "Ink-wash comic",
      "desc": "Traditional Chinese brushwork with open space and a classical mood",
      "tag": "Chinese style"
    },
    "drama_screenshot": {
      "label": "Drama stills",
      "desc": "Vertical frames and subtitle bars evoke a short drama",
      "tag": "Emerging"
    }
  },
  "beats": {
    "setup": "Setup",
    "development": "Build",
    "twist": "Twist",
    "ending": "Payoff"
  },
  "steps": {
    "source": "Source",
    "content": "Content",
    "format": "Format",
    "style": "Art style"
  },
  "source": {
    "novel_import": "Import a novel",
    "original": "Original idea",
    "text_import": "Imported text",
    "comic_import": "Comic adaptation"
  },
  "projectSource": {
    "novel_import": "Novel adaptation",
    "original": "Original story"
  },
  "status": {
    "draft": "Draft",
    "outlined": "Outline ready",
    "scripted": "Script ready",
    "completed": "Complete"
  },
  "density": {
    "relaxed": {
      "label": "Relaxed",
      "desc": "Give emotions and reactions more room"
    },
    "balanced": {
      "label": "Balanced",
      "desc": "Use the default comic pace"
    },
    "compact": {
      "label": "Compact",
      "desc": "Fit more story beats into each panel"
    }
  },
  "panelDensity": {
    "low": "Low density",
    "medium": "Medium density",
    "high": "High density",
    "unmarked": "Unspecified"
  },
  "panelType": {
    "establishing": "Establishing shot",
    "close_up": "Close-up",
    "action": "Action",
    "reaction": "Reaction",
    "transition": "Transition"
  },
  "sceneType": {
    "interior": "Interior",
    "exterior": "Exterior",
    "landscape": "Landscape",
    "abstract": "Abstract",
    "other": "Other"
  },
  "sceneFields": {
    "palette": {
      "label": "Color palette",
      "placeholder": "e.g. antique gold and vermilion"
    },
    "keyElements": {
      "label": "Signature elements",
      "placeholder": "e.g. dragon-carved pillars, a hanging plaque, a bronze censer"
    },
    "materials": {
      "label": "Materials",
      "placeholder": "e.g. stone, carved wood, metal"
    },
    "ambiance": {
      "label": "Mood and lighting",
      "placeholder": "e.g. dim candlelight"
    },
    "layout": {
      "label": "Spatial layout",
      "placeholder": "e.g. a long, symmetrical hall with a central dais"
    }
  },
  "exported": "Export complete",
  "settingsSaved": "Settings saved. New images will use these settings.",
  "projectCreated": "Comic project created",
  "outlineSaved": "Outline saved",
  "outlineGenerated": "Outline generated",
  "episodeScriptGenerated": "Episode {{order}} script generated",
  "confirmReplaceScript": "Replace the panel script for this episode? Future batch image generation will use the new script.",
  "sceneSaved": "Scene saved",
  "panelScriptSaved": "Panel script saved"
} as const;
