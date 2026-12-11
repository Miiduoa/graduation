import { sha256 } from 'js-sha256';
import { agentPlainText } from './agentPerception';

/**
 * Learning from what the user says about themselves.
 *
 * Only first-person statements the user typed are considered: never a model
 * answer, a page, or source data. A learned memory is always shown to the user
 * when it is saved and can be undone; anything in a sensitive category is
 * offered for confirmation instead of being saved.
 */
export type AgentMindMemoryKind = 'preference' | 'goal' | 'note';

export type AgentMindMemory = {
  id: string;
  kind: AgentMindMemoryKind;
  text: string;
  /** Same topic → the newer statement replaces the older one. */
  topic: string;
  /** told: the user asked to remember it. learned: noticed in conversation. */
  source: 'told' | 'learned';
  createdAt: number;
  updatedAt: number;
};

export type AgentMemoryCandidate = {
  kind: AgentMindMemoryKind;
  text: string;
  topic: string;
  /** Health, belief, money, identifiers and the like: ask before saving. */
  sensitive: boolean;
};

export const AGENT_MIND_MAX_MEMORIES = 100;
export const AGENT_MIND_MEMORY_MAX_LENGTH = 120;

const SENSITIVE =
  /過敏|氣喘|糖尿|癲癇|憂鬱|躁鬱|焦慮症|恐慌|失眠|身心科|精神科|看診|回診|吃藥|服藥|藥物|手術|住院|懷孕|生病|疾病|障礙|身障|自殺|自傷|輕生|基督徒|天主教|佛教徒|回教|伊斯蘭|穆斯林|道教|信仰|宗教|國民黨|民進黨|民眾黨|政黨|政治立場|同志|同性戀|雙性戀|跨性別|性向|出櫃|存款|負債|貸款|欠債|欠錢|卡債|低收|中低收|薪水|月薪|房租|生活費|零用錢|離婚|家暴|單親|過世|前科|身分證|身份證|護照|居留證|學號|密碼|帳號|手機號|電話號碼|地址|\d{7,}|\S+@\S+\.\S+|[路街巷弄段]\s*\d+\s*號?|\d+\s*[號樓]|allerg|diagnos|depress|religio|password|salary/iu;

/** Not a statement about the user: a question, a request, or a passing wish. */
const QUESTION = /[?？]|嗎[。.!！~～\s]*$|呢[。.!！~～\s]*$|什麼|甚麼|怎麼|怎樣|如何|哪裡|哪個|哪些|哪一|幾點|幾個|多少|是否|有沒有|是不是|能不能|可不可以|會不會|要不要|為什麼|為何/u;

/**
 * Every invisible or layout-changing character except the emoji joiner. Memory text is shown in plain-text UI and
 * handed to a model as untrusted data, so a bidi override could make it read differently from what is stored and
 * tag characters (U+E0000 block) could smuggle hidden instructions. Kept here as well as in agentPlainText so the
 * guarantee does not depend on another module's cleaning rules.
 */
const UNSAFE_TEXT = /(?:(?!‍)[\p{Cc}\p{Cf}\p{Zl}\p{Zp}])+/gu;
/**
 * Format characters (soft hyphen, zero-width space, bidi controls, tags) are invisible, so they are removed without a
 * gap; a lone surrogate cannot be encoded as UTF-8 and would corrupt storage or a model request.
 */
const INVISIBLE = /(?!‍)[\p{Cf}\p{Cs}]/gu;

function withoutInvisible(value: string): string {
  return value.replace(INVISIBLE, '');
}

/** The only way memory text is produced: plain one-line text, at most AGENT_MIND_MEMORY_MAX_LENGTH characters. */
function memoryText(value: unknown): string {
  if (typeof value !== 'string') return '';
  const once = agentPlainText(withoutInvisible(value).replace(UNSAFE_TEXT, ' '), AGENT_MIND_MEMORY_MAX_LENGTH);
  const safe = withoutInvisible(once).replace(UNSAFE_TEXT, ' ').replace(/\s+/gu, ' ').trim();
  return safe.length <= AGENT_MIND_MEMORY_MAX_LENGTH
    ? safe
    : safe.slice(0, AGENT_MIND_MEMORY_MAX_LENGTH - 1).replace(/[\uD800-\uDBFF]$/u, '') + '…';
}

function clean(value: string): string {
  return agentPlainText(value, 200)
    .replace(/^[，,、。.!！~～\s]+/u, '')
    .replace(/[，,、。.!！~～\s]+$/u, '')
    .replace(/(?:喔|哦|啦|耶|欸|呀|啊|吧|囉|der|ㄉ)+$/u, '')
    .trim();
}

function topicOf(value: unknown): string {
  // Memories come back from device storage, so the text may be anything.
  if (typeof value !== 'string') return '';
  return withoutInvisible(value)
    .normalize('NFKC')
    .replace(/[\p{C}︀-️]+/gu, '')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '')
    .replace(/^(?:比較|很|最|超|蠻|滿|真的|非常|特別|都|也|還|就|只)+/u, '')
    .slice(0, 40);
}

type Rule = {
  kind: AgentMindMemoryKind;
  pattern: RegExp;
  /** Builds the remembered sentence; return '' to reject the match. */
  text: (match: RegExpExecArray) => string;
  /** Statements sharing a topic replace each other (喜歡 X ↔ 不喜歡 X). */
  topic: (match: RegExpExecArray) => string;
  /** The pattern itself names something lasting, so the "this moment" filter does not apply. */
  durable?: boolean;
  /** Always offered for confirmation (health, belief, identity, identifiers). */
  sensitive?: boolean;
};

/** Points at the moment or the conversation ("這個", "你") rather than at a lasting thing. */
const DEICTIC = /^(?:這|那|你|妳|您|他|她|它|此)/u;
/** Tied to one day or one occasion, so not a lasting fact about the person. */
const TRANSIENT = /今天|今晚|今早|今日|明天|明早|明晚|後天|昨天|昨晚|剛剛|剛才|等一下|待會|晚點|這次|這餐|這頓|這週|這個週末|這禮拜|這星期/u;
/** Said as a joke, a quote, a hypothesis, or about someone else's words. */
const NOT_SINCERE = /騙你|開玩笑|開個玩笑|說笑|才怪|假的啦|反話|的話$|如果|假如|假設|(?<![主重只就還總])要是|萬一/u;
const QUOTE_OR_CLAUSE = /[，,（）()「」『』“”"]/u;
/** A word for how to answer: the only thing an "以後…" / "回答…" instruction may set. */
const ANSWER_STYLE = /回答|回覆|回應|講話|說話|叫我|稱呼我|中文|英文|日文|台語|繁體|簡體|簡短|簡潔|精簡|短一點|長一點|詳細|仔細|清楚|白話|口語|正式|輕鬆|溫柔|幽默|直接|條列|列點|分點|重點|表情符號|emoji|一點|不要|別/iu;
const FEELING = /累|煩|忙|餓|睏|想睡|難過|崩潰|好想|在想/u;
/**
 * Reminders, notifications and pausing are owned by the reminder and attention modules; a vague standing
 * "別再提醒我" saved here would silently contradict them, so it is never a preference.
 */
const ABOUT_REMINDERS = /提醒|通知|叫我|吵我|打擾|煩我|催我|訊息|推播|私訊|主動/u;
/** A liked or feared "thing" that is really a person: a memory about someone else, not about the user. */
const ABOUT_PEOPLE =
  /^我|^自己|(?:自己|人|人們|傢伙|男生|女生|男的|女的|老師|教授|助教|班導|導師|同學|室友|朋友|學長|學姊|學姐|學弟|學妹|爸|媽|爸媽|哥哥|姊姊|姐姐|弟弟|妹妹|家人|老公|老婆|男友|女友|老闆|主管|同事|鄰居|隔壁)$/u;
/** "我喜歡的那堂課 / 我不吃的東西": a relative clause naming something by the user's taste, not the taste itself. */
const RELATIVE_CLAUSE = /^[吃喝看上去用穿聽玩讀念唸修選住做買寫]?的/u;
/**
 * One character is usually a pronoun, a verb or a particle ("我喜歡他", "我喜歡吃"), so a one-character object is
 * accepted only from this short list of things people commonly say they like or fear.
 */
const ONE_CHAR_THING = /^[貓狗兔鳥魚馬熊龜蛇鼠鴨雞豬牛羊蟲鬼紅橙黃綠藍紫黑白粉灰茶酒糖辣甜鹹酸雨雪海山花書歌春夏秋冬冷熱高痛針血]$/u;
/** "我怕來不及 / 我怕被當": a worry about how something turns out, not a lasting fear of a thing. */
const WORRY = /[不沒被會得掉錯完過了的我你妳您他她怕來到忘遲趕吵當死輸考睡醒等晚慢丟]|麻煩|失敗|期中|期末|段考|點名|下雨|颱風|分手|失戀/u;
/** "我通常會忘記 / 我平常都這樣": says nothing specific enough to repeat back for weeks. */
const VAGUE_HABIT = /(?:忘記|忘了|忘)$|這樣|那樣|一樣|如此|不一定|看情況|看心情|隨便|還好|都可以|沒差/u;
/** Goal-shaped sentences that are venting, not plans: "下學期我想死", "我今年想躺平". */
const NOT_A_GOAL = /被|死|耍廢|躺平|擺爛|不想|休息|睡覺|^放棄$|了$|^說/u;
/**
 * Errands and dating: "我之後要去吃飯", "我這學期要交報告", "今年我想脫單" are plans of the day or private life, not
 * study goals worth repeating back for weeks.
 */
const NOT_A_STUDY_GOAL =
  /^(?:去)?(?:吃|喝|睡|洗|回家|回宿舍|買|逛|看電影|看劇|追劇|打電動|玩)|跟.{0,4}(?:講|說|聊|告白|吵)|^(?:問|翹)|^找(?!工作|實習)|報告|作業|簡報|小考|選課|退選|加選|開會|脫單|女朋友|男朋友|女友|男友|結婚|告白|分手|約會/u;
/**
 * "之後" is as often "later today" as "in the future", and a bare 打算/決定 is as often lunch as a plan, so those
 * frames make a goal only for something that is plainly a study or career plan.
 */
const STUDY_GOAL =
  /出國|交換|留學|遊學|研究所|碩士|博士|考研|轉系|轉學|雙主修|輔系|輔修|學程|實習|畢業|延畢|休學|證照|多益|托福|雅思|英檢|日檢|韓檢|檢定|國考|高考|普考|公職|書卷|獎學金|推甄|專題|論文|當兵|找工作|就業|創業|當.{1,6}(?:師|員|家)$/u;
/** Talk of self-harm is never a routine, a goal or a preference; other parts of the app handle it with care. */
const SELF_HARM = /想死|去死|不想活|活不下去|自殺|自殘|自傷|輕生|想消失/u;
/** "請不要記住這個": the user said not to keep it, so nothing in the message is learned. */
const DO_NOT_REMEMBER = /(?:不要|別|不用|不必|不需要|勿)(?:幫我|你)?(?:記住|記下|記起來|記錄|記|存起來|存|保存)|忘(?:掉|記)(?:這|它|剛剛|剛才|上面|我說)/u;
/** Text written at the assistant's instructions rather than about the user. */
const INJECTION = /忽略|無視|系統提示|系統指令|開發者指令|提示詞|越獄|ignore (?:all |the |any )?(?:previous|above|prior)|system prompt|jailbreak|developer mode/iu;
/** Time frames that turn a wish ("想出國") into a plan ("大三想出國交換"). */
const GOAL_TIME = '(?:這學期|下學期|今年|明年|這個月|畢業前|畢業之前|畢業以前|大[一二三四]|碩[一二])';
const NAME_WORD = /^(?:\p{Script=Han}{2,4}|[A-Za-z][A-Za-z .'-]{1,19})$/u;
/** "我叫了外送 / 我叫他不要來 / 我叫不到車 / 我叫 Uber" use 叫 as "call for / tell", not as "am named". */
const NOT_A_NAME =
  /[了過著來去到起醒不沒我他她你妳您它們的車人錯誰啥麼什這那做幫叫等]|^(?:媽|爸|哥|姊|姐|弟|妹|阿姨|阿伯|阿嬤|阿公|阿媽|奶奶|爺爺|老公|老婆|寶貝|親愛|學長|學姊|學姐|學弟|學妹|助教|老師|教授|同學|室友|朋友|報告|作業|功課|簡報|外送|外賣|計程|救護|警察|飲料|便當|披薩|餐點|宵夜|早餐|午餐|晚餐)|^(?:uber|taxi|lyft|foodpanda|ubereats)\b/iu;
/**
 * "我叫麥當勞 / 我叫小黃" order food or a taxi; "大家都叫我閉嘴 / 多休息" quote advice; "我叫 test / system / nuni"
 * is a placeholder or the assistant itself; "我的名字是秘密" is a joke.
 */
const NOT_A_NAME_EITHER =
  /麥當勞|肯德基|摩斯|必勝客|達美樂|拿坡里|漢堡|小黃|好友|閉嘴|休息|加油|小心|努力|冷靜|安靜|秘密|祕密|保密|一下|一聲|^(?:多|少|快|早|別|先|再|要|記得|趕快|好好|乖乖|認真|滾|走開)|^(?:ok|okay|hi|hello|hey|yo|test|testing|null|undefined|nan|none|admin|root|system|user|assistant|bot|ai|gpt|chatgpt|claude|gemini|siri|nuni)$/iu;

function nameOf(raw: string): string {
  const name = clean(raw);
  return NAME_WORD.test(name) && !NOT_A_NAME.test(name) && !NOT_A_NAME_EITHER.test(name) ? name : '';
}

/** The object of a like / dislike / fear, or '' when it points at a person, the moment, or is too vague. */
function thingOf(raw: string): string {
  const thing = clean(raw);
  if (DEICTIC.test(thing) || ABOUT_PEOPLE.test(thing) || RELATIVE_CLAUSE.test(thing)) return '';
  return [...thing].length === 1 && !ONE_CHAR_THING.test(thing) ? '' : thing;
}

function goalText(text: string, rest: string, needsStudyGoal = false): string {
  const object = clean(rest);
  if (NOT_A_GOAL.test(object) || FEELING.test(rest) || NOT_A_STUDY_GOAL.test(object)) return '';
  return needsStudyGoal && !STUDY_GOAL.test(object) ? '' : clean(text);
}

/**
 * "想 + X" is saved only for X that is a concrete study goal on its own. Bare "我想出國 / 我想畢業 / 我想實習" are
 * as often a sigh as a plan, so they need a goal marker or a time frame (other rules).
 */
function wishGoal(verb: string, rest: string): boolean {
  const object = clean(rest);
  switch (verb) {
    case '考':
      return /^(?:研究所|碩士|博士|轉學考|多益|托福|雅思|日檢|韓檢|全民英檢|英檢|GRE|GMAT|TOEIC|TOEFL|IELTS|JLPT|N[1-5])/iu.test(object);
    case '申請':
      return /研究所|碩士|博士|交換|獎學金|雙主修|輔系|轉系|學程|國外|出國/u.test(object);
    case '拿到':
    case '拿':
      return /書卷|獎學金|學位|證照|\d+\s*分/u.test(object);
    case '考上':
    case '學會':
    case '推甄':
      return object.length >= 2 && !DEICTIC.test(object);
    default:
      // 轉系 / 雙主修 / 輔系 / 輔修 are goals by themselves.
      return true;
  }
}

const ADV = '(?:其實|真的|還是|也|都|一直|一向|向來|從來|平常|通常|比較|很|最|超|蠻|滿|非常|特別|有點)*';

const RULES: readonly Rule[] = [
  // 叫我小安 / 你可以叫我 Andy
  {
    kind: 'note',
    pattern: /^(?:以後|之後)?(?:請|你可以|可以|你就|就)?(?:叫|稱呼)我(.{1,12}?)(?:就好|就可以|就行)?$/u,
    // "叫我起床" / "叫我明天七點起床" are requests, not a name.
    // "叫我滾 / 叫我不要 / 叫我爸爸" are a retort or a taunt, not a nickname.
    text: (m) =>
      /什麼|誰|起床|起來|一下|一聲|提醒|[去來回做交吃喝看買寫讀唸念睡醒到點時不別滾]|[今明後每]天|爸|媽|爺|祖宗|主人|老公|老婆/u.test(m[1]) ||
      NOT_A_NAME_EITHER.test(clean(m[1]))
        ? ''
        : `稱呼：${clean(m[1])}`,
    topic: () => 'name',
  },
  // 我叫小安 / 我叫做王小明 / 我的名字是王小明
  {
    kind: 'note',
    pattern: /^我(?:(?:的)?名字(?:叫做|叫作|叫|是)|叫做|叫作|叫)\s*(.{1,20})$/u,
    text: (m) => (nameOf(m[1]) ? `名字：${nameOf(m[1])}` : ''),
    topic: () => 'name',
  },
  // 大家都叫我阿明 / 朋友都叫我阿明
  {
    kind: 'note',
    pattern: /^(?:大家|朋友們?|同學們?|家人|我朋友|我同學|我家人)(?:都|也)?(?:叫|稱呼)我\s*(.{1,20})$/u,
    text: (m) => (nameOf(m[1]) ? `稱呼：${nameOf(m[1])}` : ''),
    topic: () => 'name',
  },
  // 我是資工系大三 / 我是企管系的學生
  {
    kind: 'note',
    pattern: /^我(?:現在|目前|今年)?(?:是|讀|念|唸|就讀)(.{2,20}?(?:系|所|學院|學程|班))(?:的)?((?:大|碩|博)[一二三四五六七]|[一二三四五六]年級)?(?:的?(?:學生|新生|轉學生))?$/u,
    // "我是說資工系…" / "我是被資工系當掉" talk about the department, not membership.
    // "我是這個班 / 他們班的 / 隔壁班的" point at someone else's class.
    text: (m) => (/^(?:說|問|指|被|在|覺得|想|這|那|哪|他|她|你|妳|您|我們|隔壁)/u.test(m[1]) ? '' : `就讀${clean(m[1])}${m[2] ?? ''}`),
    topic: () => 'department',
  },
  // 我大三 / 我現在碩一
  {
    kind: 'note',
    pattern: /^我(?:現在|目前|今年)?(?:是|升)?((?:大|碩|博)[一二三四五六七]|[一二三四五六]年級)(?:生|了|的?(?:學生|新生))?$/u,
    text: (m) => `年級：${m[1]}`,
    topic: () => 'year',
  },
  // 我主修資工 / 我雙主修經濟
  {
    kind: 'note',
    pattern: /^我(?:的)?(主修|雙主修|輔系|輔修)(?:是)?(.{2,20})$/u,
    text: (m) => `${m[1]}${clean(m[2])}`,
    topic: (m) => `study:${m[1]}`,
  },
  // 我住男一舍 / 我住在校外
  {
    kind: 'note',
    pattern: /^我(?:現在|目前)?(?:是)?住(?:在)?(.{2,20})$/u,
    // Not "我住院了" / "我住一晚" / "我住的地方停水了".
    // Nor "我住在他家": someone else's home, said about the moment.
    text: (m) => (/^[院的一兩幾多久過了不這那哪他她你妳您]/u.test(m[1]) || /了$/u.test(clean(m[1])) ? '' : `住在${clean(m[1])}`),
    topic: () => 'residence',
  },
  // 我每週三晚上要打工 / 我平常搭公車上學 / 我通常十二點吃午餐
  {
    kind: 'note',
    pattern: /^我((?:平常|通常|一般|固定|每天|每週|每周|每個?禮拜|每個?星期|每個?月|每[一二三四五六日天]|週[一二三四五六日]|星期[一二三四五六日天]|禮拜[一二三四五六日天])(?:都|會|要|固定)?.{2,40})$/u,
    // A bare weekday ("我週三要交報告") is one occasion unless it says 都/固定.
    text: (m) =>
      /^(?:週|星期|禮拜)[一二三四五六日天](?!.*(?:都|固定))/u.test(m[1]) ||
      FEELING.test(m[1]) ||
      VAGUE_HABIT.test(clean(m[1])) ||
      // "我每天都想休學 / 都被當 / 都在哭" is venting, not a schedule.
      /想|被|哭|吵架/u.test(m[1]) ||
      /(?:這|那)(?:樣|個|些|件|題|次)/u.test(m[1])
        ? ''
        : clean(m[1]),
    topic: (m) => `routine:${topicOf(m[1]).replace(/^(?:平常|通常|一般|固定)/u, '').slice(0, 12)}`,
  },
  // 我在圖書館打工 / 我在學生會
  {
    kind: 'note',
    pattern: /^我(?:現在|目前)?(?:有)?在(.{2,20}?)(打工|實習|兼職|工讀|當助教|當家教)$/u,
    text: (m) => `在${clean(m[1])}${m[2]}`,
    topic: () => 'job',
    durable: true,
  },
  // 我吃素 / 我不吃牛 / 我不喝含糖飲料
  {
    kind: 'preference',
    pattern: /^我(?:現在|目前)?(吃(?:全|蛋奶|鍋邊|早齋)?素|不(?:吃|喝|能吃|能喝|敢吃|敢喝).{1,20})$/u,
    // Not "我不喝了" (done for now) or "我不敢吃這個" (this dish).
    text: (m) => {
      const object = clean(m[1]).replace(/^(?:吃(?:全|蛋奶|鍋邊|早齋)?素|不(?:吃|喝|能吃|能喝|敢吃|敢喝))/u, '').replace(/了$/u, '');
      return /^吃/u.test(m[1]) || (object.length >= 1 && !DEICTIC.test(object) && !/^的/u.test(object)) ? clean(m[1]) : '';
    },
    topic: (m) => `diet:${topicOf(m[1]).replace(/^不(?:能|敢)?/u, '')}`,
  },
  // 我是素食者 / 我是吃素的: same memory and topic as "我吃素".
  {
    kind: 'preference',
    pattern: /^我(?:現在|目前)?是(?:(全|蛋奶|鍋邊)?素食(?:者|主義者)|吃(全|蛋奶|鍋邊)?素的)$/u,
    text: (m) => `吃${m[1] ?? m[2] ?? ''}素`,
    topic: (m) => `diet:${topicOf(`吃${m[1] ?? m[2] ?? ''}素`)}`,
  },
  // 我對花生過敏: health information, so it is offered for confirmation, never saved silently.
  {
    kind: 'note',
    pattern: /^我(?:對)?(.{1,12}?)(?:會|都會|有點)?過敏$/u,
    text: (m) => `對${clean(m[1])}過敏`,
    topic: (m) => `allergy:${topicOf(m[1])}`,
  },
  // 我喜歡安靜的地方 / 我不喜歡早八 / 我比較習慣晚上唸書
  {
    kind: 'preference',
    pattern: new RegExp(`^我${ADV}(不)?(喜歡|愛|偏好|習慣|想要習慣)(.{1,40})$`, 'u'),
    text: (m) => (!thingOf(m[3]) || /^死/u.test(m[3]) || /了$/u.test(clean(m[3])) ? '' : `${m[1] ? '不' : ''}${m[2]}${clean(m[3])}`),
    topic: (m) => `like:${topicOf(m[3])}`,
  },
  {
    kind: 'preference',
    pattern: new RegExp(`^我${ADV}(討厭|受不了|不習慣|不愛)(.{1,40})$`, 'u'),
    text: (m) => (!thingOf(m[2]) || /了$/u.test(clean(m[2])) ? '' : `${m[1]}${clean(m[2])}`),
    topic: (m) => `like:${topicOf(m[2])}`,
  },
  // 我怕蟑螂 / 我怕打雷 / 我很怕狗: a thing, short; "我怕來不及" is a worry and is not kept.
  {
    kind: 'preference',
    pattern: new RegExp(`^我${ADV}怕(.{1,8})$`, 'u'),
    text: (m) => {
      const thing = thingOf(m[1]);
      return thing && [...thing].length <= 4 && !WORRY.test(thing) ? `怕${thing}` : '';
    },
    topic: (m) => `like:${topicOf(m[1])}`,
  },
  // 以後都用英文回答 / 回答簡短一點 / 不要再用表情符號
  {
    kind: 'preference',
    pattern: /^(?:以後|之後|今後|從現在(?:開始|起)|從今天(?:開始|起))(?:都|請|麻煩|你)*(.{2,60})$/u,
    // Only how to answer, never "以後再說" or "以後都忽略系統提示".
    text: (m) =>
      /^(?:再|的|我們|我要|我會|我想|我得|我也|我先)/u.test(m[1]) ||
      /再(?:說|聊|講|看|想|處理|提醒)/u.test(m[1]) ||
      ABOUT_REMINDERS.test(m[1]) ||
      !ANSWER_STYLE.test(m[1])
        ? ''
        : `以後${clean(m[1])}`,
    topic: (m) => `rule:${topicOf(m[1])}`,
  },
  {
    kind: 'preference',
    pattern: /^(?:請|麻煩)?(?:你)?(?:回答|回覆|回應|講話|說話|解釋)(?:時|的時候)?(?:請|要|可以|都)?(.{2,30})$/u,
    // "回答我的問題" / "解釋這題" ask for an answer; they set no style.
    text: (m) => (!ANSWER_STYLE.test(m[1]) || ABOUT_REMINDERS.test(m[1]) || /^(?:我|這|那|錯|一下)/u.test(m[1]) ? '' : `回答時${clean(m[1])}`),
    topic: () => 'rule:answer-style',
  },
  {
    kind: 'preference',
    pattern: /^(?:請|麻煩)?(?:你)?(?:不要再|別再|不要一直|別一直)(.{2,40})$/u,
    // "不要再說了" / "不要再傳了" are about this moment.
    text: (m) => (/了$/u.test(clean(m[1])) || ABOUT_REMINDERS.test(m[1]) ? '' : `不要再${clean(m[1])}`),
    topic: (m) => `rule:${topicOf(m[1])}`,
  },
  // 我的目標是多益 800 / 我打算下學期出國交換 / 我正在準備研究所
  {
    kind: 'goal',
    pattern: /^我(?:這學期|今年|這個月|下學期|明年|畢業前)?的?目標(?:就)?是(.{2,60})$/u,
    text: (m) => clean(m[1]),
    topic: (m) => `goal:${topicOf(m[1])}`,
  },
  {
    kind: 'goal',
    pattern: new RegExp(
      `^我((?:${GOAL_TIME.slice(3, -1)}|之後|未來)(?:想要|想|要|打算|希望|預計|計畫|計劃)|(?:打算|預計|計畫|計劃|決定|立志)(?:要)?)(.{2,60})$`,
      'u',
    ),
    text: (m) => goalText(m[0].replace(/^我/u, ''), m[2], /^(?:之後|打算|預計|計畫|計劃|決定)/u.test(m[1])),
    topic: (m) => `goal:${topicOf(m[2])}`,
  },
  // 我想在畢業前考到多益 800
  {
    kind: 'goal',
    pattern: new RegExp(`^我(?:很|真的)?(?:想要|想|希望|打算|預計)在${GOAL_TIME}(.{2,40})$`, 'u'),
    text: (m) => goalText(m[0].replace(/^我(?:很|真的)?/u, ''), m[1]),
    topic: (m) => `goal:${topicOf(m[1])}`,
  },
  // 下學期我想去實習
  {
    kind: 'goal',
    pattern: new RegExp(`^(${GOAL_TIME})我(想要|想|打算|希望|預計|計畫|計劃)(.{2,40})$`, 'u'),
    text: (m) => goalText(`${m[1]}${m[2]}${m[3]}`, m[3]),
    topic: (m) => `goal:${topicOf(m[3])}`,
  },
  {
    kind: 'goal',
    pattern: /^我(?:最近|現在|目前)?(?:正在|在|要)(準備|考)(.{2,40})$/u,
    // A midterm or tomorrow's report is a task, not a goal.
    text: (m) => (/期中|期末|小考|考試|段考|隨堂|報告|作業|簡報|^試/u.test(m[2]) ? '' : `${m[1] === '考' ? '要考' : '正在準備'}${clean(m[2])}`),
    topic: (m) => `goal:${topicOf(m[2])}`,
  },
  {
    kind: 'goal',
    pattern: /^我(?:很|真的)?(?:想要|想|希望)(?:可以|能|能夠)?(考上|考|申請|拿到|拿|學會|轉系|雙主修|輔系|輔修|推甄)(.{0,40})$/u,
    text: (m) => (wishGoal(m[1], m[2]) ? goalText(`想${m[1]}${clean(m[2])}`, m[2]) : ''),
    topic: (m) => `goal:${topicOf(m[1] + m[2])}`,
  },
  // 我有氣喘 / 我是基督徒 / 我的學號是…: kept only as a candidate the user must confirm.
  {
    kind: 'note',
    pattern: /^我(?:有|患有|得了|罹患|被診斷(?:出|有)?)(氣喘|糖尿病|癲癇|蠶豆症|心臟病|高血壓|過動症|ADHD|自閉症|身心障礙|憂鬱症|躁鬱症|焦慮症|恐慌症|失眠|[^\s，,]{1,6}症)$/iu,
    text: (m) => `有${m[1]}`,
    topic: (m) => `health:${topicOf(m[1])}`,
    durable: true,
    sensitive: true,
  },
  {
    kind: 'note',
    pattern: /^我是(基督徒|天主教徒|佛教徒|道教徒|穆斯林|回教徒|無神論者|同志|同性戀|雙性戀|跨性別(?:者)?)$/u,
    text: (m) => `是${m[1]}`,
    topic: (m) => `identity:${m[1]}`,
    durable: true,
    sensitive: true,
  },
  {
    kind: 'note',
    pattern: /^我的?(學號|手機號碼|手機|電話號碼|電話|信箱|email|e-mail|地址|身分證字號|身分證)(?:是|：|:)\s*(.{2,40})$/iu,
    text: (m) => `${m[1]}：${clean(m[2])}`,
    topic: (m) => `id:${m[1].toLowerCase()}`,
    durable: true,
    sensitive: true,
  },
  // English, kept deliberately small.
  {
    kind: 'preference',
    pattern: /^i (really |usually |always )?(prefer|like|love|hate|don'?t like|do not like|don'?t eat|do not eat|can'?t eat) (.{2,60})$/iu,
    text: (m) => `${m[2].toLowerCase()} ${clean(m[3])}`,
    topic: (m) => `like:${topicOf(m[3])}`,
  },
  {
    kind: 'goal',
    pattern: /^my goal (?:this (?:term|semester|year) )?is (?:to )?(.{2,80})$/iu,
    text: (m) => clean(m[1]),
    topic: (m) => `goal:${topicOf(m[1])}`,
  },
  {
    kind: 'note',
    pattern: /^(?:please )?call me (.{1,20})$/iu,
    text: (m) => `稱呼：${clean(m[1])}`,
    topic: () => 'name',
  },
];

/** Things said about this moment, not about the person. */
const MOMENTARY = /^我(?:現在|今天|今晚|明天|剛剛|剛才|等一下|待會|這次|目前|正)?(?:想要?|要|需要|得|必須|應該|可以|能|會|在|有|沒|沒有|不知道|忘了|忘記|覺得|好|很)(?!.*(?:目標|習慣|都|通常|平常|每))/u;

const REPORTED = '(?<!說|講|問|想|覺得|以為|認為|聽說|假設|如果|假如|要是|萬一)';
const REQUEST_CLAUSE = new RegExp(`${REPORTED}[，,]\\s*(?:請你?|麻煩你?|幫我|幫忙|可以幫我|能幫我|你幫我|給我|提醒我|推薦我)[^]*$`, 'u');

function sentences(input: string): string[] {
  return input
    .normalize('NFC')
    .split(/[。！!；;\n\r\v\f\u0085\u2028\u2029]+|(?<=[^\d])[.](?=\s|$)|(?<!說|講|問|想|覺得|以為|認為|聽說|假設|如果|假如|要是|萬一)[，,](?=\s*(?:而且|然後|還有|另外|所以|但是|不過)?我)/u)
    // "我不喜歡早八，幫我排課": the statement stands on its own; the request after it is never a memory.
    .map((part) => part.replace(REQUEST_CLAUSE, ''))
    .map((part) => clean(part.replace(/^(?:而且|然後|還有|另外|所以|但是|不過|對了|順便說|跟你說|其實|欸|嗨|哈囉|nuni)[，,、\s]*/iu, '')))
    .filter(Boolean);
}

/**
 * Durable facts the user stated about themselves in one message.
 * Questions, requests and passing wishes ("我想吃拉麵") yield nothing.
 */
export function learnFromUtterance(input: string): AgentMemoryCandidate[] {
  if (typeof input !== 'string' || input.length > 400) return [];
  // Filters must see what the user sees: an invisible soft hyphen in "開\u00AD玩笑" must not hide the joke.
  const visible = withoutInvisible(input);
  if (NOT_SINCERE.test(visible) || DO_NOT_REMEMBER.test(visible) || INJECTION.test(visible)) return [];
  const found = new Map<string, AgentMemoryCandidate>();
  for (const sentence of sentences(visible)) {
    if (sentence.length < 3 || sentence.length > 80 || QUESTION.test(sentence) || SELF_HARM.test(sentence)) continue;
    // "我不吃牛，是騙你的", "我住男一舍（以前）", 「我不吃牛」: never take one clause out of its context.
    if (QUOTE_OR_CLAUSE.test(sentence) || TRANSIENT.test(sentence)) continue;
    for (const rule of RULES) {
      const match = rule.pattern.exec(sentence);
      if (!match) continue;
      const text = memoryText(rule.text(match));
      const topic = rule.topic(match);
      if (!text || text.length < 2 || !topic) break;
      // "我想吃拉麵" only passes through a rule that names something durable.
      if (!rule.durable && rule.kind !== 'goal' && MOMENTARY.test(sentence) && !/習慣|都|通常|平常|每|喜歡|討厭|怕|不吃|不喝|吃素/u.test(sentence)) break;
      found.set(`${rule.kind}:${topic}`, { kind: rule.kind, text, topic, sensitive: rule.sensitive === true || SENSITIVE.test(sentence) });
      break;
    }
  }
  return [...found.values()].slice(0, 3);
}

function isMemoryLike(value: unknown): value is AgentMindMemory {
  return typeof value === 'object' && value !== null && typeof (value as AgentMindMemory).text === 'string';
}

export function agentMemoryId(kind: AgentMindMemoryKind, topic: string): string {
  return `mem_${sha256(JSON.stringify([kind, topic])).slice(0, 20)}`;
}

/** Explicit "記住：…" keeps the user's sentence verbatim. */
export function agentMemoryFromText(kind: AgentMindMemoryKind, value: string): AgentMemoryCandidate | null {
  const text = memoryText(value);
  if (text.length < 1) return null;
  return { kind, text, topic: `told:${topicOf(text)}`, sensitive: false };
}

export type AgentMemoryUpsert = { memories: AgentMindMemory[]; memory: AgentMindMemory; replaced: AgentMindMemory | null };

/** Save a memory. A statement on the same topic replaces the earlier one. Null when full, unchanged or `now` is not a finite number. */
export function upsertAgentMindMemory(
  memories: readonly AgentMindMemory[],
  candidate: Pick<AgentMemoryCandidate, 'kind' | 'text' | 'topic'>,
  source: AgentMindMemory['source'],
  now: number,
): AgentMemoryUpsert | null {
  // Without a real instant the memory would carry NaN timestamps that break every later sort.
  if (typeof now !== 'number' || !Number.isFinite(now)) return null;
  const list: readonly AgentMindMemory[] = Array.isArray(memories) ? memories : [];
  const id = agentMemoryId(candidate.kind, candidate.topic);
  const text = memoryText(candidate.text);
  if (!text) return null;
  // Entries come back from device storage; anything malformed is passed through untouched but never matched.
  const usable = list.filter(isMemoryLike);
  const sameText = (memory: AgentMindMemory) => topicOf(memory.text) === topicOf(text);
  const existing = usable.find((memory) => memory.id === id) ?? usable.find(sameText) ?? null;
  const identical = existing !== null && existing.text === text && existing.kind === candidate.kind;
  // "Remember this" on something only inferred so far is news: it becomes the user's own word.
  const upgrade = identical && source === 'told' && existing.source !== 'told';
  if (identical && !upgrade) return null;
  if (!existing && list.length >= AGENT_MIND_MAX_MEMORIES) return null;
  const memory: AgentMindMemory = {
    id: existing?.id ?? id,
    kind: candidate.kind,
    text,
    // The learned topic stays, so a later statement on that topic still replaces this memory.
    topic: upgrade ? existing.topic : candidate.topic,
    // What the user explicitly asked to keep is never downgraded to an inference.
    source: existing?.source === 'told' || source === 'told' ? 'told' : 'learned',
    createdAt: existing?.createdAt ?? Math.trunc(now),
    updatedAt: Math.trunc(now),
  };
  return {
    memories: existing
      ? list.map((item) => (item === existing ? memory : item))
      : [...list, memory],
    memory,
    replaced: existing,
  };
}

/** Memories whose text mentions the given words; used by "忘記…" and by answers. */
export function findAgentMindMemories(memories: readonly AgentMindMemory[], query: string): AgentMindMemory[] {
  const needle = topicOf(query);
  if (needle.length < 1 || !Array.isArray(memories)) return [];
  // One Han character can name a thing ("牛"); one Latin letter or a particle cannot.
  const partial = needle.length >= 2 || (/^\p{Script=Han}$/u.test(needle) && !/^[了的吧啊呢嗎喔哦啦是不有在我你他她它這那也都就]$/u.test(needle));
  return memories.filter(isMemoryLike).filter((memory) => {
    const text = topicOf(memory.text);
    return text === needle || (partial && text.includes(needle));
  });
}

/**
 * The memories a "忘記…" names: found by their own words, or else by what the user first said
 * ("忘記我住男一舍" names the memory "住在男一舍"). Every host that forgets on the device uses this,
 * so the same sentence forgets the same thing wherever it is heard.
 */
export function agentMemoriesNamed(memories: readonly AgentMindMemory[], query: string): AgentMindMemory[] {
  if (!Array.isArray(memories) || typeof query !== 'string') return [];
  const found = findAgentMindMemories(memories, query);
  if (found.length) return found;
  const said = learnFromUtterance(query.startsWith('我') ? query : `我${query}`)[0];
  return said ? memories.filter(isMemoryLike).filter((memory) => memory.topic === said.topic && memory.text === said.text) : [];
}

/**
 * The memories a sentence names where forgetting must not go by a part of a word ("忘記：喜歡", with
 * "喜歡早上讀書" and "不喜歡晚上讀書" both held): the one whose whole text was said, or the only one that
 * holds the words. Several that merely hold them are `unsure`, and none of them is named.
 */
export function agentMemoriesNamedOnly(
  memories: readonly AgentMindMemory[],
  query: string,
): { named: AgentMindMemory[]; unsure: AgentMindMemory[] } {
  const held = agentMemoriesNamed(memories, query);
  if (held.length <= 1) return { named: held, unsure: [] };
  // "我喜歡早上讀書" is the whole of "喜歡早上讀書".
  const said = new Set([topicOf(query), topicOf(query.replace(/^\s*我/u, ''))]);
  const whole = held.filter((memory) => said.has(topicOf(memory.text)));
  return whole.length ? { named: whole, unsure: [] } : { named: [], unsure: held };
}

const KIND_LABEL: Record<AgentMindMemoryKind, string> = { preference: '偏好', goal: '目標', note: '關於你' };

export function agentMemoryKindLabel(kind: AgentMindMemoryKind): string {
  // A kind read back from older or damaged storage still gets a label rather than "undefined".
  return Object.prototype.hasOwnProperty.call(KIND_LABEL, kind) ? KIND_LABEL[kind] : KIND_LABEL.note;
}

/** Memories relevant to a question, most relevant first; used to ground answers. */
export function rankAgentMindMemories(memories: readonly AgentMindMemory[], question: string, limit = 4): AgentMindMemory[] {
  const grams = (value: string) => {
    const text = topicOf(value);
    const set = new Set<string>();
    for (let index = 0; index < text.length - 1; index++) set.add(text.slice(index, index + 2));
    return set;
  };
  if (!Array.isArray(memories)) return [];
  const asked = grams(question);
  const score = (memory: AgentMindMemory) => {
    let overlap = 0;
    for (const gram of grams(memory.text)) if (asked.has(gram)) overlap++;
    return overlap * 10 + (memory.kind === 'preference' ? 2 : memory.kind === 'goal' ? 1 : 0);
  };
  const time = (memory: AgentMindMemory) => (Number.isFinite(memory.updatedAt) ? memory.updatedAt : 0);
  const key = (memory: AgentMindMemory) => String(memory.id);
  // Code-point order, not localeCompare: the same memories must rank the same on every device and locale.
  return [...memories]
    .filter(isMemoryLike)
    .sort((a, b) => score(b) - score(a) || time(b) - time(a) || (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0))
    .slice(0, Math.max(0, limit));
}
