const noop = () => {};

export function outlineFixture(overrides = {}) {
  const chapters = [{id:'chapter-1',chapterOrder:1000,title:'用户中文章节',payoffRefs:[],conflictLevel:60}];
  const volumes = [
    {id:'volume-1',sortOrder:1,title:'用户中文卷一',summary:'模型中文卷摘要一',mainPromise:'模型中文承诺一',openPayoffs:[],chapters},
    {id:'volume-2',sortOrder:2,title:'用户中文卷二',summary:'模型中文卷摘要二',mainPromise:'模型中文承诺二',openPayoffs:['用户中文兑现'],chapters:[]},
  ];
  const callbacks = Object.fromEntries([
    'onCustomVolumeCountEnabledChange','onCustomVolumeCountInputChange','onApplyCustomVolumeCount',
    'onRestoreSystemRecommendedVolumeCount','onGenerateStrategy','onCritiqueStrategy','onGenerateSkeleton',
    'onGoToCharacterTab','onGoToStructuredTab','onVolumeFieldChange','onOpenPayoffsChange','onAddVolume',
    'onRemoveVolume','onMoveVolume','onSave','onSelectedVersionChange','onCreateDraftVersion',
    'onLoadSelectedVersionToDraft','onActivateVersion','onFreezeVersion','onLoadVersionDiff',
    'onAnalyzeDraftImpact','onAnalyzeVersionImpact',
  ].map(name => [name, noop]));
  return {
    ...callbacks, hasCharacters:true, hasUnsavedVolumeDraft:true, generationNotice:'模型中文规划提示',
    readiness:{canGenerateStrategy:true,canGenerateSkeleton:true,canGenerateBeatSheet:true,canGenerateChapterList:true,blockingReasons:[]},
    volumeCountGuidance:{chapterBudget:1000,decisionVolumeCountRange:{min:2,max:4},systemRecommendedVolumeCount:3,hardPlannedVolumeRange:{min:1,max:2},targetChapterRange:{min:100,max:200},allowedVolumeCountRange:{min:1,max:10},volumeScaleProfile:'standard',volumeCountRationale:'模型中文卷数依据',userPreferredVolumeCount:null,respectedExistingVolumeCount:null},
    customVolumeCountEnabled:true,customVolumeCountInput:'4',
    strategyPlan:{recommendedVolumeCount:3,hardPlannedVolumeCount:2,readerRewardLadder:'模型中文回报梯度',escalationLadder:'模型中文升级梯度',midpointShift:'模型中文中盘',volumes:[{sortOrder:1,planningMode:'hard',roleLabel:'模型中文角色定位',coreReward:'模型中文回报'}]},
    critiqueReport:null,draftText:'模型中文派生规划',volumes,
    characterResources:[{id:'resource-1',name:'模型中文资源',summary:'模型中文资源摘要',status:'borrowed',narrativeFunction:'promise',expectedUseStartChapterOrder:1000,expectedUseEndChapterOrder:2000,holderCharacterName:'用户中文角色'}],
    volumeVersions:[{id:'version-1',version:1000,status:'active',createdAt:'2026-11-30T12:00:00Z',diffSummary:'模型中文版本依据'},{id:'version-2',version:1001,status:'draft',createdAt:'2026-11-30T13:00:00Z'}],selectedVersionId:'version-1',
    diffResult:null,impactResult:null,...overrides,
  };
}

export function pipelineFixture(overrides = {}) {
  const callbacks = Object.fromEntries([
    'onGoToCharacterTab','onPipelineFormChange','onGenerateBible','onAbortBible','onGenerateBeats','onAbortBeats',
    'onRunPipeline','onSelectedChapterChange','onReviewChapter','onRepairChapter','onGenerateHook','onAbortRepair',
  ].map(name => [name, noop]));
  const score={coherence:80,repetition:10,pacing:70,voice:80,engagement:90,overall:65};
  return {
    ...callbacks,novelId:'novel-stable',worldInjectionSummary:null,hasCharacters:true,
    pipelineForm:{startOrder:1,endOrder:2,maxRetries:2,runMode:'fast',autoReview:true,autoRepair:false,skipCompleted:true,qualityThreshold:75,repairMode:'light_repair'},maxOrder:1000,
    bibleStreamContent:'模型中文圣经流',beatsStreamContent:'模型中文拍点流',pipelineMessage:'模型中文运行提示',
    chapters:[{id:'chapter-1',order:1000,title:'用户中文章节一'},{id:'chapter-2',order:1001,title:'用户中文章节二'}],selectedChapterId:'chapter-1',
    reviewResult:{score,issues:[]},repairBeforeContent:'用户中文原稿',repairAfterContent:'模型中文修复稿',repairStreamContent:'模型中文修复流',
    qualitySummary:score,chapterReports:[{...score,chapterId:'chapter-1'},{...score,chapterId:'chapter-2',overall:85}],
    bible:{mainPromise:'模型中文主承诺',coreSetting:'模型中文核心设定',worldRules:'模型中文世界记录'},plotBeats:[{id:'beat-stable',chapterOrder:1000,title:'模型中文拍点',status:'planned',beatType:'opening'}],...overrides,
  };
}
