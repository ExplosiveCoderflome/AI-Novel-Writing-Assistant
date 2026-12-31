import { prisma } from "./prisma";

export const DEMO_SAMPLE_NOVEL_ID_PREFIX = "demo-sample-novel-";

interface SampleChapterSeed {
  id: string;
  order: number;
  title: string;
  summary: string;
  purpose: string;
  hook: string;
  expectation: string;
  taskSheet: string;
  content: string;
  completed: boolean;
  targetWordCount: number;
}

interface SampleNovelSeed {
  id: string;
  worldId: string;
  volumeId: string;
  writingLanguage: "zh-CN" | "en";
  title: string;
  penName: string;
  description: string;
  targetAudience: string;
  bookSellingPoint: string;
  first30ChapterPromise: string;
  genreId: string;
  primaryStoryModeId: string;
  defaultChapterLength: number;
  estimatedChapterCount: number;
  targetWordCount: number;
  world: {
    name: string;
    description: string;
    worldType: string;
    axioms: string;
    background: string;
    geography: string;
    factions: string;
    conflicts: string;
    overviewSummary: string;
  };
  characters: Array<{
    id: string;
    name: string;
    role: string;
    castRole: string;
    storyFunction: string;
    relationToProtagonist: string;
    personality: string;
    background: string;
    currentGoal: string;
    currentState: string;
  }>;
  volume: {
    title: string;
    summary: string;
    mainPromise: string;
    climax: string;
    nextVolumeHook: string;
  };
  chapters: SampleChapterSeed[];
}

const DEMO_SAMPLE_NOVELS: SampleNovelSeed[] = [
  {
    id: "demo-sample-novel-zh",
    worldId: "demo-sample-world-zh",
    volumeId: "demo-sample-volume-zh-1",
    writingLanguage: "zh-CN",
    title: "雾港守灯人（示例）",
    penName: "示例作者",
    description: "海雾封港的第十七年，旧灯塔值夜日志里多出了一页尚未到来的航船记录。新人守灯员沈砚发现，每一次灯芯熄灭，码头上就会少掉一个人的名字。",
    targetAudience: "偏好强氛围悬疑、推理伏笔与紧凑章节钩子的读者",
    bookSellingPoint: "规则异常的旧灯塔 + 真实港城细节 + 每章可验证的线索推进",
    first30ChapterPromise: "揭开雾港七号航标失踪案的真实时间线，并找到维持灯塔长明而不吞噬记忆的办法。",
    genreId: "genre_suspense_thriller",
    primaryStoryModeId: "story_mode_mystery_inference",
    defaultChapterLength: 2800,
    estimatedChapterCount: 30,
    targetWordCount: 84000,
    world: {
      name: "雾港旧航标区",
      description: "常年被咸湿海雾笼罩的半废弃港口，依靠三座老式煤油灯塔指引夜间航道。",
      worldType: "近现代悬疑港城",
      axioms: "1. 雾季夜间七点后必须点亮主灯，熄灯超过三分钟会导致航标钟倒走。\n2. 凡被写进旧值夜日志的船名，必在三日内靠岸。",
      background: "十七年前一场大雾吞没了返航的货轮「青礁号」，此后雾港外航道被划为禁区，但港务局仍按月拨款维护七号旧灯塔。",
      geography: "防波堤尽头的七号灯塔、铁皮屋连片的盐仓码头、潮退后才露出的旧引水栈桥。",
      factions: "港务档案室、老渔民互助会、夜间打捞队。",
      conflicts: "港务局急于封存旧日志，而失踪船员家属与守灯人都在寻找当年的真实航线。",
      overviewSummary: "一座被海雾与旧航标规则锁住的港口城市，所有异常都藏在值夜日志与潮汐时间差里。",
    },
    characters: [
      {
        id: "demo-sample-char-zh-1",
        name: "沈砚",
        role: "主角",
        castRole: "protagonist",
        storyFunction: "新任灯塔值夜员，以机械修表匠的细致习惯逐条核对异常线索",
        relationToProtagonist: "本人",
        personality: "克制、敏锐、习惯记录时间误差，嘴上嫌麻烦却不肯放过漏洞",
        background: "原在镇上修钟表，因兄长曾是「青礁号」水手，主动接下无人愿去的七号灯塔夜班。",
        currentGoal: "查明值夜日志中多出的那一页是谁写下的。",
        currentState: "刚接班第二晚，在灯室暗格里找到半枚刻着日期的黄铜航标牌。",
      },
      {
        id: "demo-sample-char-zh-2",
        name: "林栀",
        role: "关键盟友",
        castRole: "deuteragonist",
        storyFunction: "港务档案馆整理员，掌握历史航船登记与潮汐表",
        relationToProtagonist: "暗中交换线索的合作者",
        personality: "冷静、警觉、做事留退路",
        background: "负责清点待销毁的旧港务卷宗，发现十七年前的事故报告被人抽走了两页。",
        currentGoal: "在卷宗封存前把缺页内容和灯塔日志对上号。",
        currentState: "带着影印潮汐表来到码头，提醒沈砚今晚涨潮比历书早了九分钟。",
      },
      {
        id: "demo-sample-char-zh-3",
        name: "周老栓",
        role: "知情长辈",
        castRole: "mentor",
        storyFunction: "退居码头的上一任守灯人，知道规矩却不敢明说",
        relationToProtagonist: "前任交接人",
        personality: "沉默寡言、极守旧规、听到雾笛会本能掐表",
        background: "守了十七年七号灯塔，临退休前突然要求提前离岗。",
        currentGoal: "保住沈砚平安熬过这个雾季，不让他打开底层储油间。",
        currentState: "只在白天送补给上堤，天黑前绝不回头看灯室。",
      },
    ],
    volume: {
      title: "第一卷：潮汐熄灯夜",
      summary: "沈砚接手七号灯塔后，从一页提前出现的日志入手，逐步揭开「青礁号」返航与港务档案缺页的隐秘联系。",
      mainPromise: "用扎实的值夜细节和一步步可核对的线索，把雾港第一晚的异常推向高潮。",
      climax: "大雾夜主灯意外熄灭，一艘没有登记号的旧货轮鸣笛靠向防波堤。",
      nextVolumeHook: "登上栈桥的并不是船员，而是一只封着沈砚兄长笔迹的铁皮箱。",
    },
    chapters: [
      {
        id: "demo-sample-ch-zh-1",
        order: 1,
        title: "第一章：多出来的值夜记录",
        summary: "沈砚在雾夜接班，发现灯塔挂钟慢了九分钟，且值夜日志里已提前写好了今晚的雾笛记录。",
        purpose: "立住雾港氛围、主角修表匠的观察习惯与核心异常钩子。",
        hook: "日志落款日期正是今晚，可字迹墨水早已干透。",
        expectation: "读者想立刻弄清是谁提前写下记录，以及九分钟时间差意味着什么。",
        taskSheet: "1. 用具体触觉写雾夜防波堤与灯室交接。\n2. 通过主角校准挂钟引出九分钟误差。\n3. 结尾落在提前写好的值夜日志页上，不直接解释真相。",
        completed: true,
        targetWordCount: 2800,
        content: `防波堤上的铁栏杆摸上去总带着一层洗不掉的盐霜。沈砚提着煤油桶走到七号灯塔脚下时，雾已经漫过了第三级石阶，把远处盐仓码头的轮廓泡成了一片灰白的纸。

周老栓站在铁门里头等他，手里攥着那串磨得发亮的黄铜钥匙。老人没多寒暄，只把钥匙往沈砚掌心一按，目光顺着楼梯往上看了一眼：“七点整点灯，灯芯修到半寸高。听见雾笛也别下楼，等潮退。”

“要是真有船靠过来呢？”沈砚问。

周老栓脚步顿了顿，拉紧雨衣领口往雾里退了半步：“外航道封了十七年，哪来的船。”

铁门合上后，塔里只剩下海浪拍打礁石的闷响。沈砚沿螺旋铁梯爬上灯室，习惯性地先抬头看墙上的老式挂钟——表盘蒙着水汽，指针停在六点五十一分。他从口袋里摸出自己的机械怀表对了一眼，皱起眉。

怀表显示整七点。挂钟整整慢了九分钟。

他搬过木凳正要拨针，指尖碰到表壳时却听见齿轮咬合得极稳，并不是缺油走慢，倒像被人刻意往回拨过。灯室窗外，白雾贴着玻璃缓慢翻卷，像一只手掌按在窗面上。

沈砚按周老栓的说法先点亮了主灯。暖黄的光柱刺开玻璃，旋转着扫过漆黑的海面。等火苗稳住，他才坐到值夜桌前，翻开那本厚重的牛皮值夜日志，准备补记今晚的点灯时间。

纸页翻到最后一行时，他的笔尖停在了半空。

那一页并不是空白的。上面用极细的钢笔字工整地写着一行记录：

“十一月十七日，晚七点零九分，东侧航道闻雾笛三声，灯芯晃而未灭，见灰白船影过三号礁。”

沈砚下意识抬头看了眼日历，又低头摸了摸纸面。

今天就是十一月十七日。离七点零九分还有七分钟，可纸上的蓝黑墨水已经干透，边缘微微泛黄，像是早在几天前就写进去了。

就在他指腹摩挲着那行字时，窗外浓雾深处，沉闷的雾笛声毫无预兆地响了起来。

一声。两声。第三声拖得极长，震得灯室玻璃细细发颤。主灯火苗猛地矮下去半寸，在墙上拉出一道歪斜的黑影。

沈砚低头看表。

指针正好落在七点零九分。`,
      },
      {
        id: "demo-sample-ch-zh-2",
        order: 2,
        title: "第二章：少了九分钟的潮汐表",
        summary: "天亮后林栀带着旧港务档案的潮汐表赶来，两人比对出十七年前「青礁号」失踪当晚同样出现过九分钟的记录空白。",
        purpose: "引入关键盟友林栀，把昨晚的孤立异常接入十七年前的旧案主线。",
        hook: "林栀指出昨晚日志的笔迹，与档案室里周老栓年轻时的签名截然不同——却和沈砚兄长的入职表一模一样。",
        expectation: "推动主角与林栀决定夜探底层储油间，核实黄铜航标牌的来历。",
        taskSheet: "1. 白天退潮后的码头做视觉反差。\n2. 两人核对潮汐表与日志时间，给出实打实的线索推进。\n3. 结尾用笔迹比对抛下新钩子。",
        completed: true,
        targetWordCount: 2800,
        content: `天亮时雾散了一半，退潮后的礁石滩上露出一排生锈的旧系缆桩。沈砚一夜没合眼，正蹲在灯塔底层的门廊下擦拭灯罩，防波堤那头便走来一个拎着帆布文件袋的年轻女人。

她鞋边沾着码头特有的灰泥，走到铁门前先递过一张港务档案室的工作证：“林栀。我听说七号塔换了新值夜员，想借去年的值夜日志核对一组潮位。”

“借旧的可以，昨晚那本不行。”沈砚没起身，把抹布搭回水桶沿，“昨晚发生了点怪事，周叔走得急，没留话。”

林栀打量了他两秒，从文件袋里抽出一张折得整齐的影印潮汐表，平铺在石阶上：“如果我猜得没错，昨晚你的挂钟，或者雾笛的时间，比标准历书错开了九分钟。”

沈砚手里的动作停住了。

灯室桌面上，两份相隔十七年的纸页被并排压在黄铜镇纸下。左边是林栀带来的旧港务卷宗影印件，记录着十七年前「青礁号」失联当晚的观测数据——从七点整到七点零九分之间，整整九分钟的水位与风向栏是一片空白，旁边只盖了一枚红色的「核销」印章。

右边是昨晚翻开的那页值夜日志。

“这不是周老栓写的。”林栀指尖沿着蓝黑字迹划过去，声音压低了些，“档案室里存着他十七年来的签收单，他写‘七’字习惯带钩，这一页干干净净，一笔不拖。”

沈砚盯着那个「雾」字的收笔，喉结微微动了一下。那是他最熟悉的习惯——每次写完最后一笔，笔尖都会往左轻轻顿一下，留下一个小墨点。

他从口袋里掏出半枚刚在灯室暗格里找到的黄铜航标牌，放在纸页旁边。牌面背面刻着一串模糊的编号，正是「青礁号」的船籍尾号。

“我哥当年上船前，也是这么写字的。”沈砚说，“可他的名字，十七年前就已经写进失踪名单里了。”

窗外海风忽然转冷，潮水重新漫上第一级石阶。林栀合上文件袋，目光转向灯塔向下延伸的铁梯：“周老栓交接时，是不是让你别进底层储油间？”`,
      },
      {
        id: "demo-sample-ch-zh-3",
        order: 3,
        title: "第三章：储油间的铜锁（待续写）",
        summary: "沈砚与林栀借白天巡检名义查看底层储油间，发现旧油桶后藏着一台仍在缓慢走字的潮汐记录仪。",
        purpose: "推进储油间调查，让访客连接自己的模型后可直接从这一章继续体验 AI 续写。",
        hook: "记录仪的纸带上，正缓缓吐出今晚涨潮后的新坐标。",
        expectation: "连接模型后可在本章继续生成或进入导演台调整大纲。",
        taskSheet: "1. 描写进入储油间的压迫感与油味细节。\n2. 发现旧潮汐记录仪与「青礁号」船籍铭牌的对应关系。\n3. 结尾在纸带新坐标处停住，留给下一章行动目标。",
        completed: false,
        targetWordCount: 2800,
        content: "",
      },
    ],
  },
  {
    id: "demo-sample-novel-en",
    worldId: "demo-sample-world-en",
    volumeId: "demo-sample-volume-en-1",
    writingLanguage: "en",
    title: "The Glass Harbor (Sample)",
    penName: "Sample Author",
    description: "In a fog-locked port where every lighthouse log predicts incoming ships, apprentice watchmaker Mara Vance discovers an entry dated tonight—written in ink that dried days ago.",
    targetAudience: "Readers who enjoy atmospheric coastal mysteries, tight close-POV prose, and fair-play clues.",
    bookSellingPoint: "Tactile harbor setting + verifiable clue chain + crisp chapter-end turns",
    first30ChapterPromise: "Uncover what really happened during the nine missing minutes of the merchant brig Halcyon and expose who altered the port ledger.",
    genreId: "genre_en_mystery_detective",
    primaryStoryModeId: "story_mode_en_investigation",
    defaultChapterLength: 2000,
    estimatedChapterCount: 24,
    targetWordCount: 48000,
    world: {
      name: "Port Veyra & the Outer Breakwater",
      description: "A salt-stained northern harbor cut off by seasonal sea fog, guided by three kerosene beacons along the outer shoals.",
      worldType: "Coastal Mystery / Grounded Speculative",
      axioms: "1. Beacon Seven must be lit by seven sharp; any blackout longer than three minutes throws off the tidal bell.\n2. Every vessel name recorded in the brass-bound watch log eventually reaches the breakwater.",
      background: "Seventeen winters ago, the cargo brig Halcyon vanished nine minutes outside the inner channel. The channel was sealed, yet the Harbor Board still pays a solitary keeper to maintain Beacon Seven.",
      geography: "Beacon Seven at the end of the granite jetty, the corrugated salt sheds along Wharf Four, and the submerged pilot pier visible only at low tide.",
      factions: "The Harbor Registry, the Retired Keepers' Guild, and the Night Salvage Crew.",
      conflicts: "Registry officials want the old maritime ledgers sealed before winter audit, while missing-crew families suspect the official timeline was falsified.",
      overviewSummary: "A fog-bound harbor where every maritime secret is hidden inside watch logs, brass tallies, and a nine-minute gap in the tidal charts.",
    },
    characters: [
      {
        id: "demo-sample-char-en-1",
        name: "Mara Vance",
        role: "Protagonist",
        castRole: "protagonist",
        storyFunction: "Former watchmaker turned night keeper who checks every anomaly by instrument and timeline",
        relationToProtagonist: "Self",
        personality: "Observant, dry-humored, stubborn about small discrepancies",
        background: "Took the solitary Beacon Seven shift because her older brother served aboard the Halcyon before it disappeared.",
        currentGoal: "Find out who wrote tonight's entry in the watch log before the shift even began.",
        currentState: "Starting her second night on duty with a half-stamped brass harbor tally found in the lamp room drawer.",
      },
      {
        id: "demo-sample-char-en-2",
        name: "Owen Mercer",
        role: "Key Ally",
        castRole: "deuteragonist",
        storyFunction: "Harbor Registry archivist with access to historical tide tables and ship manifests",
        relationToProtagonist: "Cautious investigative partner",
        personality: "Methodical, guarded, quick to cross-check paperwork",
        background: "Noticed two pages missing from the Halcyon inquiry folder while boxing records for permanent storage.",
        currentGoal: "Match the missing inquiry minutes against the lighthouse watch log before the audit closes.",
        currentState: "Walking down the breakwater at dawn with photocopied tide charts.",
      },
      {
        id: "demo-sample-char-en-3",
        name: "Silas Hale",
        role: "Reluctant Witness",
        castRole: "mentor",
        storyFunction: "Retiring lighthouse keeper who obeys the harbor's unspoken rules without explaining them",
        relationToProtagonist: "Previous keeper",
        personality: "Terse, superstitious about clocks, fiercely protective in quiet ways",
        background: "Kept Beacon Seven lit for seventeen winters before abruptly requesting early retirement.",
        currentGoal: "Keep Mara out of the lower oil cellar until the fog season breaks.",
        currentState: "Delivers supplies only in daylight and never looks back at the lantern once dusk falls.",
      },
    ],
    volume: {
      title: "Book I: The Seventh Bell",
      summary: "Mara inherits Beacon Seven, uncovers a pre-written watch log entry, and joins archivist Owen Mercer to trace the nine missing minutes of the Halcyon.",
      mainPromise: "Deliver atmospheric coastal suspense where every clue is grounded, concrete, and earned on the page.",
      climax: "During a dead-fog blackout, an unregistered hull sounds three low horns outside the sealed channel.",
      nextVolumeHook: "What washes onto the pilot pier is not a crewman, but a tin chart case sealed in Mara's brother's handwriting.",
    },
    chapters: [
      {
        id: "demo-sample-ch-en-1",
        order: 1,
        title: "Chapter 1: The Pre-Written Watch",
        summary: "Mara relieves Silas at Beacon Seven, spots a deliberate nine-minute lag on the wall clock, and finds tonight's foghorn entry already written in dry ink.",
        purpose: "Establish the harbor atmosphere, Mara's watchmaker eye, and the opening mystery hook.",
        hook: "At 7:09 sharp—the exact minute already inked into the ledger—three foghorns roll out of the sealed channel.",
        expectation: "Make the reader eager to learn who wrote the entry and why the clock was set nine minutes slow.",
        taskSheet: "1. Ground the handover on the salt-slick breakwater with concrete sensory detail.\n2. Introduce the nine-minute clock discrepancy through Mara's pocket watch.\n3. Close on the three foghorns matching the pre-written ledger line.",
        completed: true,
        targetWordCount: 2000,
        content: `Salt crusted the iron railings along the breakwater until every rung felt like coarse sandpaper under Mara's gloves. By the time she hauled the kerosene tin to the foot of Beacon Seven, fog had swallowed the third stone step and reduced Wharf Four to a smear of wet chalk.

Silas Hale waited inside the heavy door with the brass key ring already looped around his thumb. He did not offer a speech. He pressed the cold metal into her palm and glanced once up the iron spiral. "Lamp lit by seven sharp. Trim the wick to half an inch. If you hear a horn off the east shoal, stay upstairs until the tide turns."

"And if a boat's actually lost out there?" Mara asked.

Silas pulled his oilskin collar tighter and stepped back into the mist. "Channel's been closed seventeen years. Nothing out there is lost."

Once the door latched, only the muffled thump of swell against granite filled the tower. Mara climbed to the lantern room and checked the wall clock out of habit. Condensation hazed the glass; the hands stood at six fifty-one. She thumbed open her own pocket watch and frowned.

Seven on the dot. The wall clock was nine minutes slow.

She stepped onto a stool to correct it, then paused with her fingers on the brass bezel. The escapement ticked with clean, even authority. Nothing inside was gummed or dragging. Someone had wound the hands back on purpose. Outside the panes, white fog pressed against the glass like an open palm.

Mara lit the main mantle first. A warm blade of light cut into the dark water and began its slow sweep. Only when the flame settled did she sit at the timber desk and open the leather watch log to enter her shift.

Her nib hovered halfway to the page.

The final sheet was not blank. Across the top ruled line, neat iron-gall lettering read:

"November 17, 7:09 PM. Three foghorns off the east channel. Mantle dipped, held steady. Grey hull passed Third Reef."

Mara checked the wall calendar, then brushed her thumb across the ink.

Tonight was November 17. Seven oh-nine was still seven minutes away, yet the ink had dried flat and faintly brown around the edges, as though written days ago.

Before she could turn the page back, a low foghorn rolled out of the white dark beyond the breakwater.

Once. Twice. The third blast held long enough to rattle the lantern glass. Inside the chimney, the flame shrank half an inch and threw a lopsided shadow across the desk.

Mara looked down at her pocket watch.

The minute hand clicked neatly onto seven oh-nine.`,
      },
      {
        id: "demo-sample-ch-en-2",
        order: 2,
        title: "Chapter 2: Nine Missing Minutes",
        summary: "At low tide, Registry archivist Owen Mercer brings copies of the Halcyon inquiry charts, revealing the exact same nine-minute blank—and handwriting that matches Mara's brother.",
        purpose: "Bring Owen into the investigation and tie last night's log directly to the seventeen-year-old Halcyon mystery.",
        hook: "Owen confirms the handwriting isn't Silas's, and Mara recognizes the tiny hook at the end of her brother's letters.",
        expectation: "Set up their daytime check of the locked oil cellar Silas warned her never to open.",
        taskSheet: "1. Contrast daylight low-tide harbor visuals against Chapter 1's fog night.\n2. Lay the two records side by side so the nine-minute clue lands cleanly.\n3. End on the decision to inspect the lower oil cellar.",
        completed: true,
        targetWordCount: 2000,
        content: `Morning thinned the fog just enough to expose the rusted mooring rings along the lower reef. Mara had not slept. She was wiping soot from the spare glass chimney in the doorway when a young man in a damp wool coat came down the jetty carrying a waxed canvas satchel.

He stopped at the threshold and held up a Harbor Registry pass. "Owen Mercer. Word reached the office that Beacon Seven changed hands. I need last winter's watch log to cross-check tide heights."

"You can look at last winter's," Mara said, setting the rag across the bucket rim. "Not last night's. Not until you tell me why the Registry suddenly cares about old tides."

Owen studied her for two quiet seconds, then drew a folded photostat from his satchel and smoothed it over the top step. "Because unless I'm wrong, your clock—or a horn off the east shoal—ran nine minutes off the published almanac last night."

Mara's hand froze on the brass rim.

Upstairs, two pages separated by seventeen years lay side by side under a lead paperweight. On the left sat Owen's copy of the Halcyon inquiry chart: between 7:00 and 7:09 PM on the night the brig vanished, both tide and bearing columns stood completely empty, stamped across in faded red with a single word—Cleared.

On the right lay last night's watch log.

"That isn't Silas Hale's hand," Owen said quietly, tracing the dark downstrokes without touching the paper. "I have seventeen years of his supply receipts upstairs. He hooks every seven. This writer never does."

Mara stared at the final stroke of the word Reef. At the tail of the letter, the nib had paused and left a tiny speck of ink to the left—a habit she had watched across a kitchen table every winter of her childhood.

From her coat pocket, she set down the half-stamped brass harbor tally she had found wedged behind the desk drawer at dawn. Along the chipped edge ran the hull registry digits of the Halcyon.

"My brother wrote like that," Mara said. "And the Registry listed him dead seventeen winters ago."

A cold draft shifted up the stairwell from the lower tower. Owen slid the charts back into his satchel and looked toward the iron steps leading down. "When Silas handed you the keys, did he tell you to stay out of the oil cellar?"`,
      },
      {
        id: "demo-sample-ch-en-3",
        order: 3,
        title: "Chapter 3: The Brass Padlock (Ready to Continue)",
        summary: "Mara and Owen inspect the locked lower oil cellar during daylight and discover an old mechanical tide recorder still printing fresh coordinates.",
        purpose: "Leave Chapter 3 planned with a ready writing contract so Demo visitors can connect their own API Key and draft Chapter 3 immediately.",
        hook: "The paper tape inside the tide recorder is still moving, marking tonight's channel bearing.",
        expectation: "Visitors can browse Chapters 1–2 with zero setup, then connect a model to write Chapter 3 or start their own novel.",
        taskSheet: "1. Ground the descent into the oil cellar with kerosene smell and cold stone acoustics.\n2. Reveal the active tide recorder linked to the Halcyon's hull digits.\n3. Close on the freshly printed bearing for tonight's high tide.",
        completed: false,
        targetWordCount: 2000,
        content: "",
      },
    ],
  },
];

export async function seedDemoSampleNovels(): Promise<{ novelsSeeded: number }> {
  let novelsSeeded = 0;

  for (const sample of DEMO_SAMPLE_NOVELS) {
    const genreExists = await prisma.novelGenre.findUnique({
      where: { id: sample.genreId },
      select: { id: true },
    });
    const storyModeExists = await prisma.novelStoryMode.findUnique({
      where: { id: sample.primaryStoryModeId },
      select: { id: true },
    });

    await prisma.world.upsert({
      where: { id: sample.worldId },
      create: {
        id: sample.worldId,
        name: sample.world.name,
        description: sample.world.description,
        worldType: sample.world.worldType,
        axioms: sample.world.axioms,
        background: sample.world.background,
        geography: sample.world.geography,
        factions: sample.world.factions,
        conflicts: sample.world.conflicts,
        overviewSummary: sample.world.overviewSummary,
        status: "published",
      },
      update: {
        name: sample.world.name,
        description: sample.world.description,
        worldType: sample.world.worldType,
        axioms: sample.world.axioms,
        background: sample.world.background,
        geography: sample.world.geography,
        factions: sample.world.factions,
        conflicts: sample.world.conflicts,
        overviewSummary: sample.world.overviewSummary,
        status: "published",
      },
    });

    await prisma.novel.upsert({
      where: { id: sample.id },
      create: {
        id: sample.id,
        title: sample.title,
        penName: sample.penName,
        description: sample.description,
        targetAudience: sample.targetAudience,
        bookSellingPoint: sample.bookSellingPoint,
        first30ChapterPromise: sample.first30ChapterPromise,
        writingLanguage: sample.writingLanguage,
        writingMode: "original",
        projectMode: "co_pilot",
        creationExperience: "professional",
        narrativeForm: "long_novel",
        narrativePov: "third_person",
        pacePreference: "balanced",
        defaultChapterLength: sample.defaultChapterLength,
        estimatedChapterCount: sample.estimatedChapterCount,
        targetWordCount: sample.targetWordCount,
        projectStatus: "in_progress",
        storylineStatus: "completed",
        outlineStatus: "completed",
        worldId: sample.worldId,
        genreId: genreExists?.id ?? null,
        primaryStoryModeId: storyModeExists?.id ?? null,
      },
      update: {
        title: sample.title,
        description: sample.description,
        writingLanguage: sample.writingLanguage,
        creationExperience: "professional",
        worldId: sample.worldId,
        genreId: genreExists?.id ?? null,
        primaryStoryModeId: storyModeExists?.id ?? null,
      },
    });

    for (const character of sample.characters) {
      await prisma.character.upsert({
        where: { id: character.id },
        create: {
          id: character.id,
          novelId: sample.id,
          name: character.name,
          role: character.role,
          castRole: character.castRole,
          storyFunction: character.storyFunction,
          relationToProtagonist: character.relationToProtagonist,
          personality: character.personality,
          background: character.background,
          currentGoal: character.currentGoal,
          currentState: character.currentState,
        },
        update: {
          name: character.name,
          role: character.role,
          castRole: character.castRole,
          storyFunction: character.storyFunction,
          relationToProtagonist: character.relationToProtagonist,
          personality: character.personality,
          background: character.background,
          currentGoal: character.currentGoal,
          currentState: character.currentState,
        },
      });
    }

    await prisma.volumePlan.upsert({
      where: { id: sample.volumeId },
      create: {
        id: sample.volumeId,
        novelId: sample.id,
        sortOrder: 1,
        title: sample.volume.title,
        summary: sample.volume.summary,
        mainPromise: sample.volume.mainPromise,
        climax: sample.volume.climax,
        nextVolumeHook: sample.volume.nextVolumeHook,
        status: "active",
      },
      update: {
        title: sample.volume.title,
        summary: sample.volume.summary,
        mainPromise: sample.volume.mainPromise,
        climax: sample.volume.climax,
        nextVolumeHook: sample.volume.nextVolumeHook,
      },
    });

    for (const chapter of sample.chapters) {
      await prisma.chapter.upsert({
        where: { id: chapter.id },
        create: {
          id: chapter.id,
          novelId: sample.id,
          order: chapter.order,
          title: chapter.title,
          content: chapter.content,
          generationState: chapter.completed ? "approved" : "planned",
          chapterStatus: chapter.completed ? "completed" : "pending_generation",
          targetWordCount: chapter.targetWordCount,
          conflictLevel: chapter.order === 1 ? 65 : 75,
          revealLevel: chapter.order === 1 ? 50 : 70,
          hook: chapter.hook,
          expectation: chapter.expectation,
          taskSheet: chapter.taskSheet,
          qualityScore: chapter.completed ? 92 : null,
          continuityScore: chapter.completed ? 94 : null,
          characterScore: chapter.completed ? 91 : null,
          pacingScore: chapter.completed ? 92 : null,
        },
        update: {
          title: chapter.title,
          content: chapter.content,
          hook: chapter.hook,
          expectation: chapter.expectation,
          taskSheet: chapter.taskSheet,
        },
      });

      const planId = `${chapter.id}-plan`;
      await prisma.volumeChapterPlan.upsert({
        where: { id: planId },
        create: {
          id: planId,
          volumeId: sample.volumeId,
          chapterId: chapter.id,
          chapterOrder: chapter.order,
          title: chapter.title,
          summary: chapter.summary,
          purpose: chapter.purpose,
          targetWordCount: chapter.targetWordCount,
          taskSheet: chapter.taskSheet,
        },
        update: {
          chapterId: chapter.id,
          title: chapter.title,
          summary: chapter.summary,
          purpose: chapter.purpose,
          taskSheet: chapter.taskSheet,
        },
      });
    }

    const isZh = sample.writingLanguage === "zh-CN";
    const firstChapterId = sample.chapters[0]?.id ?? null;
    await prisma.bookContract.upsert({
      where: { novelId: sample.id },
      create: {
        novelId: sample.id,
        readingPromise: sample.first30ChapterPromise,
        protagonistFantasy: isZh
          ? "以修表匠的精密直觉抽丝剥茧，逐步拆解雾港十七年封锁真相。"
          : "Use a watchmaker's precision to unravel the seventeen-year fog-harbor mystery.",
        coreSellingPoint: sample.bookSellingPoint,
        chapter3Payoff: isZh
          ? "核对航标钟九分钟误差，确认值夜日志并非人为恶作剧。"
          : "Verify the nine-minute clock drift and confirm the logbook entry is no prank.",
        chapter10Payoff: isZh
          ? "拼出青礁号失踪当夜的真实潮汐时间线与失踪档案缺页。"
          : "Piece together the true tide timeline and missing archive pages from the night the freighter vanished.",
        chapter30Payoff: isZh
          ? "揭晓七号灯塔长明规则的代价，决定雾港航道的命运。"
          : "Uncover the true price of keeping Beacon No. 7 lit and decide the harbor's fate.",
        escalationLadder: isZh
          ? "日志异常 → 档案缺页 → 货轮夜靠 → 灯塔底层秘密"
          : "Logbook anomaly -> missing archives -> phantom freighter -> lighthouse vault secret",
        relationshipMainline: isZh
          ? "沈砚与林栀在猜疑与互保中建立默契，同时试探周老栓的沉默底线。"
          : "Wary alliance between the keeper and archivist while testing the retired keeper's silence.",
        absoluteRedLinesJson: JSON.stringify(
          isZh
            ? ["不得用梦境或幻觉强行抹平已埋下的物理线索", "主角行动必须与时间误差和潮汐规则严格自洽"]
            : ["Never hand-wave physical clues as dreams", "Keep all deductions consistent with the tide and clock rules"],
        ),
      },
      update: {
        readingPromise: sample.first30ChapterPromise,
        coreSellingPoint: sample.bookSellingPoint,
      },
    });

    const samplePayoffs = isZh
      ? [
        {
          ledgerKey: "sample:clock_drift_9min",
          title: "航标挂钟固定慢九分钟",
          summary: "灯塔挂钟与涨潮时间存在九分钟误差，指向十七年前青礁号失踪夜的记录篡改。",
          scopeType: "book" as const,
          currentStatus: "setup" as const,
          targetStartChapterOrder: 1,
          targetEndChapterOrder: 10,
          firstSeenChapterOrder: 1,
          lastTouchedChapterOrder: 1,
          setupChapterId: firstChapterId,
          lastTouchedChapterId: firstChapterId,
        },
        {
          ledgerKey: "sample:brass_beacon_tag",
          title: "灯室暗格里的半枚黄铜航标牌",
          summary: "刻着失踪日期的半枚航标牌与港务档案缺页对应，是追查兄长下落的关键物证。",
          scopeType: "volume" as const,
          currentStatus: "hinted" as const,
          targetStartChapterOrder: 2,
          targetEndChapterOrder: 15,
          firstSeenChapterOrder: 1,
          lastTouchedChapterOrder: 1,
          setupChapterId: firstChapterId,
          lastTouchedChapterId: firstChapterId,
        },
      ]
      : [
        {
          ledgerKey: "sample:clock_drift_9min",
          title: "Nine-minute beacon clock drift",
          summary: "The nine-minute offset between the beacon clock and the tide table points to falsified records from seventeen years ago.",
          scopeType: "book" as const,
          currentStatus: "setup" as const,
          targetStartChapterOrder: 1,
          targetEndChapterOrder: 10,
          firstSeenChapterOrder: 1,
          lastTouchedChapterOrder: 1,
          setupChapterId: firstChapterId,
          lastTouchedChapterId: firstChapterId,
        },
        {
          ledgerKey: "sample:brass_beacon_tag",
          title: "Half brass beacon plate in the lamp-room recess",
          summary: "A dated brass plate linking the missing freighter crew to the excised port-authority archive pages.",
          scopeType: "volume" as const,
          currentStatus: "hinted" as const,
          targetStartChapterOrder: 2,
          targetEndChapterOrder: 15,
          firstSeenChapterOrder: 1,
          lastTouchedChapterOrder: 1,
          setupChapterId: firstChapterId,
          lastTouchedChapterId: firstChapterId,
        },
      ];

    for (const payoff of samplePayoffs) {
      await prisma.payoffLedgerItem.upsert({
        where: {
          novelId_ledgerKey: {
            novelId: sample.id,
            ledgerKey: payoff.ledgerKey,
          },
        },
        create: {
          novelId: sample.id,
          ...payoff,
          confidence: 0.95,
        },
        update: {
          title: payoff.title,
          summary: payoff.summary,
          currentStatus: payoff.currentStatus,
        },
      });
    }

    const starterProfile = await prisma.styleProfile.findFirst({
      orderBy: { createdAt: "asc" },
      select: { id: true },
    });
    if (starterProfile) {
      const existingBinding = await prisma.styleBinding.findFirst({
        where: {
          targetType: "novel",
          targetId: sample.id,
          styleProfileId: starterProfile.id,
        },
        select: { id: true },
      });
      if (!existingBinding) {
        await prisma.styleBinding.create({
          data: {
            styleProfileId: starterProfile.id,
            targetType: "novel",
            targetId: sample.id,
            priority: 1,
            weight: 1,
            enabled: true,
          },
        });
      }
    }

    novelsSeeded += 1;
  }

  return { novelsSeeded };
}
