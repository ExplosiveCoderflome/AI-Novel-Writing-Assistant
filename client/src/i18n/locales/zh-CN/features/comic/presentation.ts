export default {
  "styles": {
    "webtoon_color": {
      "label": "彩色韩漫",
      "desc": "鲜艳配色，干净线条"
    },
    "bl_manga": {
      "label": "彩色少女漫",
      "desc": "柔和色调，精致五官"
    },
    "shounen_bw": {
      "label": "黑白少年漫",
      "desc": "粗犷线条，动感构图"
    },
    "ink_traditional": {
      "label": "水墨国风",
      "desc": "毛笔笔触，淡彩晕染"
    },
    "chibi": {
      "label": "Q版萌漫",
      "desc": "圆润可爱，夸张表情"
    },
    "realistic": {
      "label": "写实风格",
      "desc": "细腻光影，真实感"
    }
  },
  "formats": {
    "webtoon": {
      "label": "条漫",
      "desc": "竖向长格，逐格下滑阅读，韩漫/手机主流形态",
      "tag": "最流行"
    },
    "4koma": {
      "label": "四格漫",
      "desc": "四格竖排一页，起承转合，适合日常喜剧",
      "tag": "经典"
    },
    "single_page": {
      "label": "单页漫",
      "desc": "一页多格，格子大小自由，传统日漫页面",
      "tag": "传统"
    },
    "cinematic": {
      "label": "电影分镜",
      "desc": "宽幅横画面，电影感构图，史诗动作场面",
      "tag": "大气"
    },
    "chat_comic": {
      "label": "聊天漫",
      "desc": "对话气泡主导，轻量日常，社交媒体友好",
      "tag": "轻快"
    },
    "chibi_comic": {
      "label": "Q版萌漫",
      "desc": "圆润可爱的 Q 版人物，萌系轻松风",
      "tag": "萌系"
    },
    "ink_comic": {
      "label": "水墨国风",
      "desc": "传统水墨笔触，古风意境，留白美学",
      "tag": "国风"
    },
    "drama_screenshot": {
      "label": "短剧截图漫",
      "desc": "竖版视频帧风格，字幕条 + 场景感",
      "tag": "新兴"
    }
  },
  "beats": {
    "setup": "起",
    "development": "承",
    "twist": "转",
    "ending": "合"
  },
  "steps": {
    "source": "来源",
    "content": "内容",
    "format": "形态",
    "style": "画风"
  },
  "source": {
    "novel_import": "导入小说",
    "original": "原创灵感",
    "text_import": "文本导入",
    "comic_import": "漫画改编"
  },
  "projectSource": {
    "novel_import": "小说改编",
    "original": "原创"
  },
  "status": {
    "draft": "草稿",
    "outlined": "大纲已生成",
    "scripted": "脚本已生成",
    "completed": "已完成"
  },
  "density": {
    "relaxed": {
      "label": "舒展",
      "desc": "情绪和反应更清楚"
    },
    "balanced": {
      "label": "均衡",
      "desc": "默认漫画节奏"
    },
    "compact": {
      "label": "紧凑",
      "desc": "剧情推进更密集"
    }
  },
  "panelDensity": {
    "low": "低密度",
    "medium": "中密度",
    "high": "高密度",
    "unmarked": "未标注"
  },
  "panelType": {
    "establishing": "定场镜头",
    "close_up": "特写",
    "action": "动作",
    "reaction": "反应",
    "transition": "转场"
  },
  "sceneType": {
    "interior": "室内",
    "exterior": "室外",
    "landscape": "风景",
    "abstract": "抽象",
    "other": "其他"
  },
  "sceneFields": {
    "palette": {
      "label": "主色板",
      "placeholder": "如：暗金与朱红"
    },
    "keyElements": {
      "label": "标志元素",
      "placeholder": "如：盘龙石柱、悬空匾额、青铜香炉"
    },
    "materials": {
      "label": "材质",
      "placeholder": "如：石材、木雕、金属"
    },
    "ambiance": {
      "label": "氛围光照",
      "placeholder": "如：幽暗烛光"
    },
    "layout": {
      "label": "空间结构",
      "placeholder": "如：纵深对称，高台居中"
    }
  },
  "exported": "导出完成",
  "settingsSaved": "设置已更新，新图片将使用新设置生成",
  "projectCreated": "漫画项目已创建",
  "outlineSaved": "大纲已保存",
  "outlineGenerated": "大纲生成完成",
  "episodeScriptGenerated": "第 {{order}} 话脚本生成完成",
  "confirmReplaceScript": "重新生成会替换本话已有格子脚本，并影响后续批量生图。继续生成吗？",
  "sceneSaved": "场景已保存",
  "panelScriptSaved": "画面脚本已保存"
} as const;
